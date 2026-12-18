package seatapp.service;

import java.io.IOException;
import java.net.http.HttpClient;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Clock;
import java.time.Duration;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import seatapp.service.InstagramOffice.Progress;

/** PC専用。署名済みの分身照会・進捗・公開済み業務記録だけを固定ホストへ送る。 */
@Component
public class InstagramOfficeClient {
    public record Worker(Long seatId, String avatar, String costume) {}
    private static final String BASE = "https://seats.nittohbs.com";
    private final PrivateKey key;
    private final RestClient http;
    private final Clock clock;

    @Autowired
    public InstagramOfficeClient(@Value("${SEAT_IG_OFFICE_PRIVATE_KEY:}") String encoded,
                                 @Value("${SEAT_IG_RELAY_PRIVATE_KEY:}") String relayKey,
                                 @Value("${SEAT_IG_OFFICE_PUBLIC_KEY:}") String publicKey) {
        // AWSからPCへの通知の折り返し、写真用鍵の流用を防ぐ。
        this(!publicKey.isBlank() || encoded.equals(relayKey) ? "" : encoded, Clock.systemUTC(), null);
    }

    InstagramOfficeClient(String encoded, Clock clock, RestClient http) {
        this.key = decode(encoded);
        this.clock = clock;
        this.http = key != null && http == null ? networkClient() : http;
    }

    private static RestClient networkClient() {
        var client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER)
                .connectTimeout(Duration.ofSeconds(4)).build();
        var factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(6));
        return RestClient.builder().requestFactory(factory).build();
    }

    private static PrivateKey decode(String encoded) {
        if (encoded.isBlank() || encoded.length() > 256) return null;
        try {
            var spec = new PKCS8EncodedKeySpec(Base64.getDecoder().decode(encoded));
            var key = KeyFactory.getInstance("Ed25519").generatePrivate(spec);
            return Base64.getEncoder().encodeToString(key.getEncoded()).equals(encoded) ? key : null;
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            return null;
        }
    }

    public boolean enabled() { return key != null; }

    private static IllegalStateException failed() { return new IllegalStateException("IG-OFFICE"); }

    static boolean validRoster(List<Worker> workers) {
        if (workers == null || workers.size() > 48) return false;
        var used = new HashSet<Long>();
        for (Worker w : workers) {
            if (w == null || !InstagramOffice.workerId(w.seatId(), w.avatar()) || !used.add(w.seatId())
                    || w.costume() == null || !AccountService.COSTUMES.contains(w.costume())) return false;
        }
        return true;
    }

    public List<Worker> workers() {
        try {
            var bytes = post(InstagramOffice.WORKERS, InstagramOffice.ALL_OFFICES);
            var workers = List.of(InstagramOffice.JSON.readValue(bytes, Worker[].class));
            if (!validRoster(workers)) throw failed();
            return workers;
        } catch (IOException | GeneralSecurityException | RuntimeException e) {
            throw failed();
        }
    }

    public void send(String avatar, Long seatId, String kind, Long delta,
                     Long partnerSeatId, String partnerAvatar, Long analysisStartedAt) {
        if (seatId == null) return;
        var event = new Progress(avatar, seatId, kind, delta, partnerSeatId, partnerAvatar, analysisStartedAt);
        if (!event.valid(clock.millis())) throw failed();
        try {
            post(InstagramOffice.EVENT, InstagramOffice.JSON.writeValueAsBytes(event));
        } catch (IOException | GeneralSecurityException | RuntimeException e) {
            throw failed();
        }
    }

    public void report(InstagramOffice.Report report) {
        if (report == null || !report.valid(clock.millis())) throw failed();
        try {
            byte[] body = InstagramOffice.JSON.writeValueAsBytes(report);
            if (body.length > InstagramOffice.REPORT_LIMIT) throw failed();
            post(InstagramOffice.REPORT, body);
        } catch (IOException | GeneralSecurityException | RuntimeException e) {
            throw failed();
        }
    }

    void updateTv(OfficeTv.Batch snapshot) {
        try {
            post(InstagramOffice.TV, InstagramOffice.JSON.writeValueAsBytes(snapshot));
        } catch (IOException | GeneralSecurityException | RuntimeException e) {
            throw failed();
        }
    }

    private byte[] post(String path, byte[] body) throws GeneralSecurityException {
        if (!enabled()) throw failed();
        String time = Long.toString(clock.instant().getEpochSecond());
        String nonce = UUID.randomUUID().toString();
        var signer = Signature.getInstance("Ed25519");
        signer.initSign(key);
        InstagramOffice.message(signer, path, time, nonce, body);
        String signature = Base64.getEncoder().encodeToString(signer.sign());
        return http.post().uri(BASE + path).contentType(MediaType.APPLICATION_JSON)
                .header("X-Office-Time", time).header("X-Office-Nonce", nonce).header("X-Office-Signature", signature)
                .header(HttpHeaders.CACHE_CONTROL, "no-cache")
                .contentLength(body.length).body(out -> out.write(body))
                .exchange((request, response) -> {
                    var headers = response.getHeaders();
                    if (!nonce.equals(headers.getFirst("X-Office-Nonce"))
                            || !headers.getValuesAsList(HttpHeaders.CACHE_CONTROL).contains("no-store")) throw failed();
                    int status = response.getStatusCode().value();
                    if (path.equals(InstagramOffice.EVENT) || path.equals(InstagramOffice.REPORT)
                            || path.equals(InstagramOffice.TV)) {
                        if (status != 204) throw failed();
                        return new byte[0];
                    }
                    if (status != 200 || !MediaType.APPLICATION_JSON.isCompatibleWith(headers.getContentType())) throw failed();
                    byte[] bytes = response.getBody().readNBytes(4097);
                    if (bytes.length > 4096) throw failed();
                    return bytes;
                });
    }
}
