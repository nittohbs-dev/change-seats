package seatapp.controller;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import seatapp.service.ApiException;
import seatapp.service.InstagramAutomation;
import seatapp.service.InstagramService;

/** 管理者が自動運用の状態・公開履歴・反応を確認する。画面からの公開操作は設けない。 */
@RestController
@RequestMapping("/api/admin/instagram")
public class InstagramController {
    private final InstagramService instagram;
    private final InstagramAutomation automation;

    public InstagramController(InstagramService instagram, InstagramAutomation automation) {
        this.instagram = instagram;
        this.automation = automation;
    }

    @GetMapping
    InstagramService.Preview preview() {
        return instagram.preview();
    }

    @GetMapping("/automation")
    InstagramAutomation.Status automation() {
        return automation.status();
    }

    @PostMapping("/photo")
    Map<String, Boolean> photo(@RequestParam(defaultValue = "") String username,
                               @RequestParam(defaultValue = "") String avatar,
                               @RequestParam(defaultValue = "") String seatId,
                               @RequestParam(required = false) Long photoOpenAt, HttpServletRequest request) throws IOException {
        String type = request.getContentType();
        if (type == null || !MediaType.IMAGE_JPEG_VALUE.equalsIgnoreCase(type.split(";", 2)[0].trim()))
            throw new ApiException(400, "IG-PHOTO");
        if (!seatId.matches("[1-9][0-9]{0,8}")) throw new ApiException(409, "IG-SLOT");
        automation.receive(username, avatar, Long.valueOf(seatId), photoOpenAt, request.getInputStream());
        return Map.of("accepted", true);
    }

    @PostMapping("/verify")
    InstagramService.Verification verify(@RequestParam(defaultValue = "") String username) {
        return instagram.verify(username);
    }

    @GetMapping("/posts")
    Map<String, Object> posts() {
        return Map.of("posts", instagram.posts(), "metrics", instagram.metrics());
    }

    @PostMapping("/insights")
    InstagramService.Post insights(@RequestParam(defaultValue = "") String mediaId,
                                    @RequestParam(defaultValue = "") String username) {
        return instagram.insights(mediaId, username);
    }
}
