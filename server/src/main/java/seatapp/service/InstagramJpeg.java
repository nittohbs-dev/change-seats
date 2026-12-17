package seatapp.service;

import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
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
        return read(input, false);
    }

    // リールの縦長サムネイルも検査する。元の投稿写真の寸法条件は変えない。
    static byte[] forTv(byte[] jpeg) {
        return read(new ByteArrayInputStream(jpeg), true);
    }

    private static byte[] read(InputStream input, boolean forTv) {
        int limit = forTv ? 100 * 1024 : MAX;
        var reader = ImageIO.getImageReadersByFormatName("jpeg").next();
        try {
            byte[] raw = input.readNBytes(limit + 1);
            if (raw.length > limit) throw invalid();
            try (var source = new MemoryCacheImageInputStream(new ByteArrayInputStream(raw));
                 var bytes = new ByteArrayOutputStream();
                 var target = new MemoryCacheImageOutputStream(bytes)) {
                reader.setInput(source, true, true);
                reader.addIIOReadWarningListener((r, warning) -> { throw invalid(); });
                int w = reader.getWidth(0), h = reader.getHeight(0);
                if (forTv ? w < 32 || h < 32 || w > 640 || h > 640
                        : w < 320 || h < 320 || w > 1440 || h > 1440 || w * 100 < h * 80 || w * 100 > h * 191)
                    throw invalid();
                if (!ImageIO.write(reader.read(0), "jpeg", target) || bytes.size() > limit) throw invalid();
                return bytes.toByteArray();
            }
        } catch (IOException | RuntimeException e) {
            throw invalid();
        } finally {
            reader.dispose();
        }
    }

    // 一時配信サービスが形式・寸法を検査済みのJPEGだけを縮小する。失敗時も本文は残す。
    static byte[] thumbnail(byte[] validated) {
        var reader = ImageIO.getImageReadersByFormatName("jpeg").next();
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(validated));
             var bytes = new ByteArrayOutputStream();
             var output = new MemoryCacheImageOutputStream(bytes)) {
            reader.setInput(input, true, true);
            var image = reader.read(0);
            double scale = Math.min(1, 384.0 / Math.max(image.getWidth(), image.getHeight()));
            var preview = new BufferedImage((int) Math.round(image.getWidth() * scale),
                    (int) Math.round(image.getHeight() * scale), BufferedImage.TYPE_INT_RGB);
            var g = preview.createGraphics();
            try {
                g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
                g.drawImage(image, 0, 0, preview.getWidth(), preview.getHeight(), null);
            } finally {
                g.dispose();
            }
            if (!ImageIO.write(preview, "jpeg", output) || bytes.size() > 86 * 1024) return null;
            return bytes.toByteArray();
        } catch (IOException | RuntimeException e) {
            return null;
        } finally {
            reader.dispose();
        }
    }

    private static ApiException invalid() { return new ApiException(400, "IG-PHOTO"); }
}
