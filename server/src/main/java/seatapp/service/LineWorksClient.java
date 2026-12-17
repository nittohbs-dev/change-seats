package seatapp.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JOSEObjectType;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jose.proc.DefaultJOSEObjectTypeVerifier;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.interfaces.RSAPrivateKey;
import java.text.ParseException;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.core.env.Environment;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.security.converter.RsaKeyConverters;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;

/** LINE WORKS で本人を認証し、NBSProject と同じ代表組織の職級を確認する。 */
public class LineWorksClient {
    public record Member(String tenantId, String userId, String name) {}
    private static final String ISSUER = "https://auth.worksmobile.com";
    private static final String OAUTH = ISSUER + "/oauth2/v2.0";
    private static final String USERS = "https://www.worksapis.com/v1.0/users/{id}";
    private final RestClient http;
    private final String callback, clientId, clientSecret, tenant, domain, serviceAccount, employee, bp, crownSubject;
    private final RSAPrivateKey privateKey;
    private final Set<String> admins = new HashSet<>();
    private String directoryToken;
    private Instant refreshAt = Instant.EPOCH;

    public static LineWorksClient create(Environment env) {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NEVER).build());
        factory.setReadTimeout(Duration.ofSeconds(10));
        return new LineWorksClient(env, RestClient.builder().requestFactory(factory)
                .defaultStatusHandler(s -> !s.is2xxSuccessful() && !s.isError(), (req, res) -> { throw unavailable(); })
                .build());
    }

    LineWorksClient(Environment env, RestClient http) {
        this.http = http;
        URI origin = URI.create(env.getRequiredProperty("SEAT_ORIGIN").strip());
        if (origin.getHost() == null || origin.getUserInfo() != null || origin.getQuery() != null
                || origin.getFragment() != null || !List.of("", "/").contains(origin.getPath())
                || !("https".equals(origin.getScheme()) || ("http".equals(origin.getScheme())
                    && List.of("localhost", "127.0.0.1", "[::1]").contains(origin.getHost())))) {
            throw new IllegalArgumentException("SEAT_ORIGIN には HTTPS のオリジンまたはローカル開発用 URL を指定してください");
        }
        callback = origin.resolve("/api/auth/lineworks/callback").toString();
        clientId = required(env, "CLIENT_ID");
        clientSecret = required(env, "CLIENT_SECRET");
        tenant = required(env, "TENANT_ID");
        String crownId = env.getProperty("SEAT_LW_CROWN_USER_ID", "").strip();
        if (!crownId.isEmpty() && !crownId.matches("[a-zA-Z0-9_-]{1,200}")) {
            throw new IllegalArgumentException("SEAT_LW_CROWN_USER_ID に LINE WORKS ユーザー ID を指定してください");
        }
        crownSubject = crownId.isEmpty() ? null : tenant + ":" + normalize(crownId);
        domain = required(env, "DOMAIN_ID");
        serviceAccount = required(env, "SERVICE_ACCOUNT");
        employee = required(env, "EMPLOYEE_LEVEL_ID");
        bp = required(env, "BP_LEVEL_ID");
        for (String id : required(env, "ADMIN_IDS").split("[,\\s]+")) {
            if (!id.isEmpty()) admins.add(normalize(id));
        }
        if (admins.isEmpty() || admins.stream().anyMatch(id -> !id.matches("[a-zA-Z0-9_-]{1,200}"))) {
            throw new IllegalArgumentException("PORTAL_LW_ADMIN_IDS に管理者のユーザー ID を指定してください");
        }
        if (!tenant.matches("[0-9]+") || !domain.matches("[0-9]+") || employee.equals(bp)) {
            throw new IllegalArgumentException("LINE WORKS のテナント・ドメイン・職級 ID を確認してください");
        }
        String pem = required(env, "PRIVATE_KEY").replace("\\n", "\n");
        try {
            privateKey = RsaKeyConverters.pkcs8().convert(new ByteArrayInputStream(pem.getBytes(StandardCharsets.US_ASCII)));
            if (privateKey == null || privateKey.getModulus().bitLength() < 2048) throw new IllegalArgumentException();
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("PORTAL_LW_PRIVATE_KEY には RSA 秘密鍵（PKCS#8）を指定してください");
        }
    }

    private static String required(Environment env, String key) {
        String name = "PORTAL_LW_" + key;
        String value = env.getProperty(name, "").strip();
        if (value.isEmpty()) throw new IllegalArgumentException(name + " が未設定です");
        return value;
    }

    public boolean secure() { return callback.startsWith("https://"); }
    public boolean isAdmin(String subject) { return admins.contains(subject); }
    public String crownSubject() { return crownSubject; }

    public String authorize(String state, String nonce) {
        return UriComponentsBuilder.fromUriString(OAUTH + "/authorize")
                .queryParam("response_type", "code").queryParam("scope", "openid")
                .queryParam("client_id", "{id}").queryParam("redirect_uri", "{callback}")
                .queryParam("state", state).queryParam("nonce", nonce)
                .encode().buildAndExpand(clientId, callback).toUriString();
    }

    public Member authenticate(String code, String nonce) {
        var form = new LinkedMultiValueMap<String, String>();
        form.add("grant_type", "authorization_code");
        form.add("code", code);
        form.add("redirect_uri", callback);
        String raw = token(form).path("id_token").textValue();
        if (raw == null || raw.isBlank() || raw.length() > 16000) throw unavailable();
        return profile(verify(raw, nonce));
    }

    private String verify(String raw, String nonce) {
        JsonNode keys = http.get().uri(OAUTH + "/certs/{tenant}", tenant).retrieve().body(JsonNode.class);
        if (keys == null || !keys.path("keys").isArray() || keys.path("keys").isEmpty()) throw unavailable();
        var processor = new DefaultJWTProcessor<SecurityContext>();
        processor.setJWSTypeVerifier(new DefaultJOSEObjectTypeVerifier<>(JOSEObjectType.JWT));
        try {
            processor.setJWSKeySelector(new JWSVerificationKeySelector<>(JWSAlgorithm.RS256,
                    new ImmutableJWKSet<>(JWKSet.parse(keys.toString()))));
        } catch (ParseException e) {
            throw unavailable();
        }
        var decoder = new NimbusJwtDecoder(processor);
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(ISSUER));
        Jwt jwt = decoder.decode(raw);
        Instant now = Instant.now();
        if (!(jwt.getHeaders().get("kid") instanceof String kid) || kid.isBlank()
                || !List.of(clientId).equals(jwt.getAudience()) || !nonce.equals(jwt.getClaim("nonce"))
                || jwt.getIssuedAt() == null || jwt.getIssuedAt().isAfter(now)
                || jwt.getIssuedAt().isBefore(now.minusSeconds(3600))
                || jwt.getExpiresAt() == null || !jwt.getExpiresAt().isAfter(now)
                || jwt.getSubject() == null || !jwt.getSubject().matches("[a-zA-Z0-9_-]{1,200}")) {
            throw unavailable();
        }
        return normalize(jwt.getSubject());
    }

    private static String normalize(String id) {
        return id.matches("(?i)[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}") ? id.toLowerCase(Locale.ROOT) : id;
    }

    /** 対象外は null。通信障害で確認できないときもアクセスを許可しない。 */
    public Member profile(String subject) {
        JsonNode row;
        try {
            String bearer = accessToken();
            row = http.get().uri(USERS, subject).headers(h -> h.setBearerAuth(bearer))
                    .accept(MediaType.APPLICATION_JSON).retrieve().body(JsonNode.class);
        } catch (HttpClientErrorException.NotFound e) {
            return null;
        } catch (HttpClientErrorException.Unauthorized e) {
            synchronized (this) { refreshAt = Instant.EPOCH; }
            throw unavailable();
        }
        if (row == null || !subject.equals(normalize(row.path("userId").asText("")))
                || !row.path("domainId").isIntegralNumber() || !domain.equals(row.path("domainId").asText())) return null;
        for (String flag : List.of("isSuspended", "isDeleted", "isPending", "isAwaiting")) {
            if (!row.path(flag).isBoolean() || row.get(flag).booleanValue()) return null;
        }
        JsonNode primary = null;
        if (!row.path("organizations").isArray()) return null;
        for (JsonNode org : row.get("organizations")) {
            if (org.path("primary").booleanValue() && domain.equals(org.path("domainId").asText())) {
                if (primary != null) return null;
                primary = org;
            }
        }
        if (primary == null || !(employee.equals(primary.path("levelId").textValue())
                || bp.equals(primary.path("levelId").textValue()))) return null;
        JsonNode name = row.path("userName");
        String display = (name.path("lastName").asText("") + " " + name.path("firstName").asText("")).strip();
        return new Member(tenant, subject, display.isEmpty() ? subject : display);
    }

    /** 共有するのはサーバー内の user.read 用トークンだけ。利用者のトークンは保存しない。 */
    private synchronized String accessToken() {
        Instant now = Instant.now();
        if (now.isBefore(refreshAt)) return directoryToken;
        var jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).type(JOSEObjectType.JWT).build(),
                new JWTClaimsSet.Builder().issuer(clientId).subject(serviceAccount)
                        .issueTime(Date.from(now)).expirationTime(Date.from(now.plusSeconds(300))).build());
        try {
            jwt.sign(new RSASSASigner(privateKey));
        } catch (JOSEException e) {
            throw unavailable();
        }
        var form = new LinkedMultiValueMap<String, String>();
        form.add("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer");
        form.add("assertion", jwt.serialize());
        form.add("scope", "user.read");
        JsonNode result = token(form);
        long seconds = result.path("expires_in").asLong();
        String value = result.path("access_token").textValue();
        if (value == null || value.isBlank() || seconds <= 0) throw unavailable();
        directoryToken = value;
        refreshAt = now.plusSeconds(Math.min(seconds, 86400) - 30);
        return directoryToken;
    }

    private JsonNode token(LinkedMultiValueMap<String, String> form) {
        form.add("client_id", clientId);
        form.add("client_secret", clientSecret);
        JsonNode result = http.post().uri(OAUTH + "/token").contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .body(form).retrieve().body(JsonNode.class);
        if (result == null) throw unavailable();
        return result;
    }

    private static IllegalStateException unavailable() {
        return new IllegalStateException("LINE WORKS の認証情報を確認できません");
    }
}
