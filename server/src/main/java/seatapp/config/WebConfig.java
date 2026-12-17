package seatapp.config;

import java.util.Optional;
import org.springframework.boot.web.server.MimeMappings;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.boot.web.servlet.server.ConfigurableServletWebServerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import seatapp.service.LineWorksClient;

/** 画面の部品（JS・CSS・3Dモデル・席の位置）を /static/ で配る。中身は app.web-dir のフォルダ。 */
@Configuration
public class WebConfig implements WebMvcConfigurer {
    private final AppPaths paths;

    public WebConfig(AppPaths paths) { this.paths = paths; }

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        registry.addResourceHandler("/static/**")
                .addResourceLocations(paths.webDir.toUri().toString())
                .setCacheControl(CacheControl.noCache());   // 毎回、変わっていないかを確認する（直した画面がすぐ出るように）
    }

    /** 本番のセッション Cookie を HTTPS に限定し、3Dモデルやモジュールの種類を正しく返す。 */
    @Bean
    WebServerFactoryCustomizer<ConfigurableServletWebServerFactory> webServer(Optional<LineWorksClient> lineWorks) {
        return (factory) -> {
            if (lineWorks.isPresent() && lineWorks.get().secure()) {
                factory.addInitializers(context -> context.getSessionCookieConfig().setSecure(true));
            }
            MimeMappings m = new MimeMappings(MimeMappings.DEFAULT);
            m.add("glb", "model/gltf-binary");
            m.add("mjs", "text/javascript");
            factory.setMimeMappings(m);
        };
    }
}
