package seatapp.controller;

import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import seatapp.service.ApiException;
import seatapp.service.OfficeWorkJournal;

/** ログイン中のオフィス画面専用。Metaへの一時配信URLとは分け、クリックした分身の写真だけを返す。 */
@RestController
public class OfficeWorkController {
    private static final String WORK = "/api/seats/{seatId:[0-9]{1,3}}/work";
    private final OfficeWorkJournal journal;

    public OfficeWorkController(OfficeWorkJournal journal) {
        this.journal = journal;
    }

    @GetMapping("/api/office/work-counts")
    ResponseEntity<OfficeWorkJournal.WorkCounts> counts() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(journal.counts());
    }

    @GetMapping(WORK)
    ResponseEntity<OfficeWorkJournal.History> history(@PathVariable long seatId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(journal.history(seatId));
    }

    @GetMapping(WORK + "/{itemId}/photo.jpg")
    ResponseEntity<byte[]> photo(@PathVariable long seatId, @PathVariable String itemId) {
        UUID id;
        try {
            id = UUID.fromString(itemId);
            if (!id.toString().equals(itemId)) throw new IllegalArgumentException();
        } catch (IllegalArgumentException e) {
            throw new ApiException(404, "IG-NOT-FOUND");
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .contentType(MediaType.IMAGE_JPEG).body(journal.photo(seatId, id));
    }
}
