package seatapp.controller;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import seatapp.service.InstagramOffice;
import seatapp.service.OfficeTv;

@RestController
public class OfficeTvController {
    private final InstagramOffice office;
    private final OfficeTv tv;

    public OfficeTvController(InstagramOffice office, OfficeTv tv) {
        this.office = office;
        this.tv = tv;
    }

    @PostMapping(InstagramOffice.TV)
    ResponseEntity<Void> receive(HttpServletRequest request) throws IOException {
        var headers = InstagramOfficeController.headers(request);
        tv.receive(office.tv(headers, request.getInputStream()));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
                .header("X-Office-Nonce", headers.nonce()).build();
    }

    @GetMapping("/api/office/tv")
    ResponseEntity<OfficeTv.Board> board() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(tv.board());
    }

    @GetMapping("/api/office/tv/{kind:PHOTO|REEL}/{publishedAt:[0-9]{1,15}}.jpg")
    ResponseEntity<byte[]> thumbnail(@PathVariable String kind, @PathVariable String publishedAt) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.IMAGE_JPEG)
                .body(tv.thumbnail(kind, publishedAt));
    }
}
