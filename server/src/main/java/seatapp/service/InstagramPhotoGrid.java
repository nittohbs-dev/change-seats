package seatapp.service;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

/** 16×16の区画ごとの平均RGBを比較。JPEGの再圧縮や、小さな人物の移動だけでは別の構図とみなさない。 */
final class InstagramPhotoGrid {
    private static final int SIDE = 16;
    private static final int LENGTH = SIDE * SIDE * 3;
    private static final int MAX_MEAN_DIFFERENCE = 12;

    private InstagramPhotoGrid() {}

    // InstagramJpeg で寸法・形式を検査し、再符号化済みの JPEG 専用。
    static byte[] compute(byte[] jpeg) {
        var reader = ImageIO.getImageReadersByFormatName("jpeg").next();
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(jpeg))) {
            reader.setInput(input, true, true);
            var image = reader.read(0);
            int w = image.getWidth(), h = image.getHeight();
            int[] sums = new int[LENGTH], counts = new int[SIDE * SIDE];
            int[] row = new int[w];
            for (int y = 0; y < h; y++) {
                image.getRGB(0, y, w, 1, row, 0, w);
                for (int x = 0; x < w; x++) {
                    int cell = y * SIDE / h * SIDE + x * SIDE / w;
                    counts[cell]++;
                    sums[3 * cell] += (row[x] >>> 16) & 255;
                    sums[3 * cell + 1] += (row[x] >>> 8) & 255;
                    sums[3 * cell + 2] += row[x] & 255;
                }
            }
            byte[] grid = new byte[LENGTH];
            for (int i = 0; i < LENGTH; i++) grid[i] = (byte) (sums[i] / counts[i / 3]);
            return grid;
        } catch (IOException e) {
            throw new IllegalArgumentException(e);
        } finally {
            reader.dispose();
        }
    }

    static void rejectSimilar(byte[] current, List<String> published) {
        for (String encoded : published) {
            byte[] past = Base64.getDecoder().decode(encoded);
            if (past.length != LENGTH) throw new IllegalStateException("写真の比較記録を確認してください");
            int difference = 0;
            for (int i = 0; i < LENGTH; i++) {
                difference += Math.abs((current[i] & 255) - (past[i] & 255));
                if (difference > MAX_MEAN_DIFFERENCE * LENGTH) break;
            }
            if (difference <= MAX_MEAN_DIFFERENCE * LENGTH) throw new ApiException(409, "IG-DUPLICATE");
        }
    }

    // 旧版で公開済みの写真は原本の保存期限が切れているため、常駐版のみアカウント別の初期値も照合。
    static void checkImported(byte[] current, Path path) {
        if (Files.notExists(path)) return;
        try {
            var grids = Files.readAllLines(path);
            if (grids.isEmpty()) throw new IllegalStateException();
            rejectSimilar(current, grids);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
