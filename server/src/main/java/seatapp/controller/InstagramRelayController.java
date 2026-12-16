package seatapp.controller;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import seatapp.service.ApiException;
import seatapp.service.InstagramRelay;

@RestController
public class InstagramRelayController {
    private final InstagramRelay relay;

    public InstagramRelayController(InstagramRelay relay) { this.relay = relay; }

    @PostMapping("/api/instagram/relay")
    ResponseEntity<InstagramRelay.Receipt> upload(HttpServletRequest request) throws IOException {
        String time = header(request, "X-Office-Time");
        String nonce = header(request, "X-Office-Nonce");
        String signature = header(request, "X-Office-Signature");
        String type = request.getContentType();
        if (type == null || !MediaType.IMAGE_JPEG_VALUE.equalsIgnoreCase(type.split(";", 2)[0].trim()))
            throw new ApiException(415, "IG-PHOTO");
        var receipt = relay.upload(time, nonce, signature, request.getInputStream());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(receipt);
    }

    private static String header(HttpServletRequest request, String name) {
        var values = request.getHeaders(name);
        if (!values.hasMoreElements()) throw new ApiException(403, "FORBIDDEN");
        String value = values.nextElement();
        if (values.hasMoreElements()) throw new ApiException(403, "FORBIDDEN");
        return value;
    }

    @GetMapping("/api/instagram/relay/{photoId}.jpg")
    ResponseEntity<byte[]> photo(@PathVariable String photoId, HttpServletRequest request) {
        byte[] jpeg = null;
        try {
            UUID id = UUID.fromString(photoId);
            if (id.toString().equals(photoId)) jpeg = relay.photo(id).orElse(null);
        } catch (IllegalArgumentException ignored) {
            // 不正なIDも期限切れと同じ応答にする。
        }
        var response = ResponseEntity.status(jpeg == null ? 404 : 200).cacheControl(CacheControl.noStore())
                .header("X-Robots-Tag", "noindex, nofollow").header("X-Content-Type-Options", "nosniff");
        if (jpeg == null) return response.build();
        return response.contentType(MediaType.IMAGE_JPEG).contentLength(jpeg.length)
                .body("HEAD".equals(request.getMethod()) ? null : jpeg);
    }
}
