package seatapp.controller;

import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import seatapp.service.InstagramAutomation;

/** Meta が投稿画像を取りに来るための、短時間のみ有効なランダムURL。 */
@RestController
public class InstagramPhotoController {
    private final InstagramAutomation automation;

    public InstagramPhotoController(InstagramAutomation automation) {
        this.automation = automation;
    }

    @GetMapping("/api/instagram/photo/{id}.jpg")
    ResponseEntity<byte[]> photo(@PathVariable String id) {
        UUID key;
        try {
            key = UUID.fromString(id);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.notFound().build();
        }
        return automation.photo(key).map(bytes -> ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG)
                .cacheControl(CacheControl.noStore()).header("X-Robots-Tag", "noindex, nofollow").body(bytes))
                .orElseGet(() -> ResponseEntity.notFound().build());
    }
}
