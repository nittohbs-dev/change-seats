package seatapp.config;

import java.nio.file.Files;
import java.nio.file.Path;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** ファイルの置き場所。画面（HTML/JS/3Dモデル/席の位置）は app.web-dir（既定は ../web。サーバーは server/ で動く） */
@Component
public class AppPaths {
    private static final Logger log = LoggerFactory.getLogger(AppPaths.class);

    /** 画面のフォルダ（絶対パス） */
    public final Path webDir;

    public AppPaths(@Value("${app.web-dir}") String webDir) {
        this.webDir = Path.of(webDir).toAbsolutePath().normalize();
        if (!Files.isDirectory(this.webDir)) log.warn("画面のフォルダが見つからない: {}（app.web-dir / 環境変数 WEB_DIR を確認）", this.webDir);
        else log.info("画面のフォルダ: {}", this.webDir);
    }

    /** 席の位置（Blender から書き出し）。席の一覧もここから作る */
    public Path seatsJson() { return webDir.resolve("office-seats.json"); }
}
