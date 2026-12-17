package seatapp.controller;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import seatapp.service.ApiException;
import seatapp.service.InstagramOffice;
import seatapp.service.InstagramOfficeClient.Worker;

@RestController
public class InstagramOfficeController {
    private final InstagramOffice office;

    public InstagramOfficeController(InstagramOffice office) { this.office = office; }

    @PostMapping(InstagramOffice.WORKERS)
    ResponseEntity<List<Worker>> workers(HttpServletRequest request) throws IOException {
        var headers = headers(request);
        var workers = office.workers(headers, request.getInputStream());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header("X-Office-Strategy", "1")
                .header("X-Office-Nonce", headers.nonce()).body(workers);
    }

    @PostMapping(InstagramOffice.EVENT)
    ResponseEntity<Void> event(HttpServletRequest request) throws IOException {
        var headers = headers(request);
        office.notifyActivity(headers, request.getInputStream());
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
                .header("X-Office-Nonce", headers.nonce()).build();
    }

    @PostMapping(InstagramOffice.REPORT)
    ResponseEntity<Void> report(HttpServletRequest request) throws IOException {
        var headers = headers(request);
        office.report(headers, request.getInputStream());
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore())
                .header("X-Office-Nonce", headers.nonce()).build();
    }

    static InstagramOffice.Headers headers(HttpServletRequest request) {
        if (request.getQueryString() != null) throw new ApiException(403, "FORBIDDEN");
        String type = request.getContentType();
        if (type == null || !MediaType.APPLICATION_JSON_VALUE.equalsIgnoreCase(type.split(";", 2)[0].trim()))
            throw new ApiException(415, "FORBIDDEN");
        return new InstagramOffice.Headers(one(request, "X-Office-Time"),
                one(request, "X-Office-Nonce"), one(request, "X-Office-Signature"));
    }

    private static String one(HttpServletRequest request, String name) {
        var values = request.getHeaders(name);
        if (!values.hasMoreElements()) throw new ApiException(403, "FORBIDDEN");
        String value = values.nextElement();
        if (values.hasMoreElements()) throw new ApiException(403, "FORBIDDEN");
        return value;
    }
}
