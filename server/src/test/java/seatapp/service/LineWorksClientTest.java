package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.crypto.RSASSAVerifier;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import java.net.URI;
import java.time.Instant;
import java.util.Base64;
import java.util.Date;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpMethod;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;

/** 外部通信は行わず、発行元とサービスアカウントには別々の試験用の鍵を使う。 */
class LineWorksClientTest {
    private static final String ISSUER = "https://auth.worksmobile.com";
    private static final String OAUTH = ISSUER + "/oauth2/v2.0";
    private static final String CALLBACK = "https://seats.example.org/api/auth/lineworks/callback";
    private static final String USER = "https://www.worksapis.com/v1.0/users/member-1";
    private static RSAKey issuer, service;
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    private LineWorksClient client;

    @BeforeAll
    static void keys() throws Exception {
        issuer = new RSAKeyGenerator(2048).keyID("test-key").generate();
        service = new RSAKeyGenerator(2048).generate();
    }

    @BeforeEach
    void setup() throws Exception {
        String key = Base64.getEncoder().encodeToString(service.toPrivateKey().getEncoded());
        var env = new MockEnvironment().withProperty("SEAT_ORIGIN", "https://seats.example.org")
                .withProperty("PORTAL_LW_CLIENT_ID", "app-id").withProperty("PORTAL_LW_CLIENT_SECRET", "mock+secret")
                .withProperty("PORTAL_LW_TENANT_ID", "321").withProperty("PORTAL_LW_DOMAIN_ID", "42")
                .withProperty("PORTAL_LW_SERVICE_ACCOUNT", "test@example.org")
                .withProperty("PORTAL_LW_ADMIN_IDS", "member-2, member-3")
                .withProperty("PORTAL_LW_PRIVATE_KEY", "-----BEGIN PRIVATE KEY-----\\n" + key + "\\n-----END PRIVATE KEY-----")
                .withProperty("PORTAL_LW_EMPLOYEE_LEVEL_ID", "nbs").withProperty("PORTAL_LW_BP_LEVEL_ID", "bp");
        client = new LineWorksClient(env, builder.build());
    }

    @AfterEach
    void verify() { server.verify(); }

    @Test
    void 管理者一覧でのみ管理権限を判定する() {
        assertThat(client.isAdmin("member-1")).isFalse();
        assertThat(client.isAdmin("member-2")).isTrue();
        assertThat(client.isAdmin("member-3")).isTrue();
    }

    @Test
    void 認証開始時はオフィス専用の戻り先と照合用の値だけを渡す() {
        var url = URI.create(client.authorize("state", "nonce"));
        assertThat(url.toString()).startsWith(OAUTH + "/authorize?");
        var params = UriComponentsBuilder.newInstance().query(url.getQuery()).build().getQueryParams();
        assertThat(params.toSingleValueMap()).containsExactlyInAnyOrderEntriesOf(Map.of(
                "response_type", "code", "client_id", "app-id", "scope", "openid",
                "redirect_uri", CALLBACK, "state", "state", "nonce", "nonce"));
    }

    private void exchange(String invalid) throws Exception {
        Instant now = Instant.now();
        var claims = new JWTClaimsSet.Builder().issuer(ISSUER).subject("member-1").audience("app-id")
                .issueTime(Date.from(now.minusSeconds(10))).expirationTime(Date.from(now.plusSeconds(300)))
                .claim("nonce", "nonce");
        switch (invalid) {
            case "issuer" -> claims.issuer("https://example.org");
            case "audience" -> claims.audience("other-app");
            case "nonce" -> claims.claim("nonce", "wrong");
            case "expired" -> claims.expirationTime(Date.from(now.minusSeconds(1)));
            case "future" -> claims.issueTime(Date.from(now.plusSeconds(100)));
            case "stale" -> claims.issueTime(Date.from(now.minusSeconds(4000)));
            case "subject" -> claims.subject("../users");
        }
        var header = new JWSHeader.Builder(JWSAlgorithm.RS256).type(JOSEObjectType.JWT)
                .keyID(invalid.equals("kid") ? "unknown" : issuer.getKeyID()).build();
        SignedJWT jwt = new SignedJWT(header, claims.build());
        jwt.sign(new RSASSASigner(invalid.equals("signature") ? service : issuer));
        server.expect(requestTo(OAUTH + "/token")).andExpect(method(HttpMethod.POST))
                .andExpect(content().formDataContains(Map.of("grant_type", "authorization_code", "code", "a+b&c",
                        "redirect_uri", CALLBACK, "client_id", "app-id", "client_secret", "mock+secret")))
                .andRespond(withSuccess("{\"id_token\":\"" + jwt.serialize() + "\"}", APPLICATION_JSON));
        server.expect(requestTo(OAUTH + "/certs/321")).andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess(new JWKSet(issuer.toPublicJWK()).toString(), APPLICATION_JSON));
    }

    private void directoryToken() {
        server.expect(requestTo(OAUTH + "/token")).andExpect(method(HttpMethod.POST))
                .andExpect(content().formDataContains(Map.of("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer",
                        "client_id", "app-id", "client_secret", "mock+secret", "scope", "user.read")))
                .andExpect(request -> {
                    String body = ((MockClientHttpRequest) request).getBodyAsString();
                    String assertion = UriComponentsBuilder.newInstance().query(body).build()
                            .getQueryParams().getFirst("assertion");
                    try {
                        SignedJWT jwt = SignedJWT.parse(assertion);
                        assertThat(jwt.getHeader().getAlgorithm()).isEqualTo(JWSAlgorithm.RS256);
                        assertThat(jwt.verify(new RSASSAVerifier(service.toPublicJWK()))).isTrue();
                        var claims = jwt.getJWTClaimsSet();
                        assertThat(claims.getIssuer()).isEqualTo("app-id");
                        assertThat(claims.getSubject()).isEqualTo("test@example.org");
                        assertThat(claims.getExpirationTime().toInstant())
                                .isBetween(Instant.now(), claims.getIssueTime().toInstant().plusSeconds(300));
                    } catch (Exception e) { throw new AssertionError(e); }
                }).andRespond(withSuccess("{\"access_token\":\"read-token\",\"expires_in\":3600}", APPLICATION_JSON));
    }

    private ObjectNode profile() {
        var row = new ObjectMapper().createObjectNode().put("userId", "member-1").put("domainId", 42)
                .put("isSuspended", false).put("isDeleted", false).put("isPending", false).put("isAwaiting", false);
        row.putObject("userName").put("lastName", "山田").put("firstName", "花子");
        row.putArray("organizations").addObject().put("domainId", 42).put("primary", true).put("levelId", "nbs");
        return row;
    }

    private void directory(ObjectNode row) {
        directoryToken();
        server.expect(requestTo(USER)).andExpect(method(HttpMethod.GET)).andExpect(header("Authorization", "Bearer read-token"))
                .andRespond(withSuccess(row.toString(), APPLICATION_JSON));
    }

    @ParameterizedTest
    @ValueSource(strings = {"nbs", "bp"})
    void 署名を検証してから自社の在籍者を取得する(String level) throws Exception {
        exchange("");
        var row = profile();
        ((ObjectNode) row.at("/organizations/0")).put("levelId", level);
        directory(row);
        assertThat(client.authenticate("a+b&c", "nonce")).isEqualTo(new LineWorksClient.Member("321", "member-1", "山田 花子"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"signature", "kid", "issuer", "audience", "nonce", "expired", "future", "stale", "subject"})
    void 不正なIDトークンでは名簿にアクセスしない(String invalid) throws Exception {
        exchange(invalid);
        assertThatThrownBy(() -> client.authenticate("a+b&c", "nonce")).isInstanceOf(RuntimeException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"isSuspended", "isDeleted", "isPending", "isAwaiting", "missingFlag", "wrongUser",
            "domain", "otherLevel", "missingLevel", "secondary", "duplicate"})
    void 自社の有効な代表組織と対象職級が必要(String invalid) {
        var row = profile();
        var org = (ObjectNode) row.at("/organizations/0");
        switch (invalid) {
            case "missingFlag" -> row.remove("isSuspended");
            case "wrongUser" -> row.put("userId", "member-2");
            case "domain" -> row.put("domainId", 99);
            case "otherLevel" -> org.put("levelId", "ncs");
            case "missingLevel" -> org.remove("levelId");
            case "secondary" -> org.put("primary", false);
            case "duplicate" -> row.withArray("organizations").add(org.deepCopy());
            default -> row.put(invalid, true);
        }
        directory(row);
        assertThat(client.profile("member-1")).isNull();
    }

    @Test
    void 名簿側の障害ではログインできない() {
        directoryToken();
        server.expect(requestTo(USER)).andRespond(withServerError());
        assertThatThrownBy(() -> client.profile("member-1")).isInstanceOf(RuntimeException.class);
    }
}
