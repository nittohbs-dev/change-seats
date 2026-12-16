package seatapp.service;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import javax.imageio.stream.MemoryCacheImageOutputStream;

/** 描画した写真を受け取る。画像を展開する前に寸法を制限し、メタデータを引き継がず再符号化する。 */
final class InstagramJpeg {
    private static final int MAX = 2 * 1024 * 1024;

    private InstagramJpeg() {}

    static byte[] read(InputStream input) {
        var reader = ImageIO.getImageReadersByFormatName("jpeg").next();
        try {
            byte[] raw = input.readNBytes(MAX + 1);
            if (raw.length > MAX) throw invalid();
            try (var source = new MemoryCacheImageInputStream(new ByteArrayInputStream(raw));
                 var bytes = new ByteArrayOutputStream();
                 var target = new MemoryCacheImageOutputStream(bytes)) {
                reader.setInput(source, true, true);
                reader.addIIOReadWarningListener((r, warning) -> { throw invalid(); });
                int w = reader.getWidth(0), h = reader.getHeight(0);
                if (w < 320 || h < 320 || w > 1440 || h > 1440 || w * 100 < h * 80 || w * 100 > h * 191)
                    throw invalid();
                if (!ImageIO.write(reader.read(0), "jpeg", target) || bytes.size() > MAX) throw invalid();
                return bytes.toByteArray();
            }
        } catch (IOException | RuntimeException e) {
            throw invalid();
        } finally {
            reader.dispose();
        }
    }

    private static ApiException invalid() { return new ApiException(400, "IG-PHOTO"); }
}
