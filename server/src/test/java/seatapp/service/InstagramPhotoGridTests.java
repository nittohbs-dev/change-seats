package seatapp.service;

import static org.assertj.core.api.Assertions.*;
import java.awt.Color;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class InstagramPhotoGridTests {
    private static byte[] photo(int x, Color color) throws Exception {
        var image = new BufferedImage(720, 720, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(color);
        g.fillRect(0, 0, 720, 720);
        g.setColor(Color.MAGENTA);
        g.fillOval(x, 320, 120, 140);
        g.dispose();
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "jpeg", bytes);
        return InstagramPhotoGrid.compute(bytes.toByteArray());
    }

    @Test void rejectRepeatedBackgroundAndSmallMovementButAllowNewScene() throws Exception {
        var old = photo(140, Color.LIGHT_GRAY);
        var history = List.of(Base64.getEncoder().encodeToString(old));
        assertThat(history.getFirst()).hasSize(1024);
        assertThatThrownBy(() -> InstagramPhotoGrid.rejectSimilar(old, history))
                .hasFieldOrPropertyWithValue("code", "IG-DUPLICATE");
        assertThatThrownBy(() -> InstagramPhotoGrid.rejectSimilar(photo(180, Color.LIGHT_GRAY), history))
                .hasFieldOrPropertyWithValue("code", "IG-DUPLICATE");
        InstagramPhotoGrid.rejectSimilar(photo(140, Color.CYAN), history);
    }

    @Test void oldPhotosAreComparedAndCorruptHistoryFailsClosed(@TempDir Path temp) throws Exception {
        var item = photo(40, Color.ORANGE);
        Path file = temp.resolve("archive.txt");
        InstagramPhotoGrid.checkImported(item, file);
        Files.writeString(file, Base64.getEncoder().encodeToString(item));
        assertThatThrownBy(() -> InstagramPhotoGrid.checkImported(item, file))
                .hasFieldOrPropertyWithValue("code", "IG-DUPLICATE");
        Files.writeString(file, "AA==");
        assertThatThrownBy(() -> InstagramPhotoGrid.checkImported(item, file)).isInstanceOf(IllegalStateException.class);
    }
}
