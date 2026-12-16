package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.function.BooleanSupplier;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import seatapp.service.InstagramOfficeClient.Worker;

/** 時計とAWSの分身一覧を固定する。実ブラウザ、CLI、Instagramには接続しない。 */
class InstagramBackgroundTests {
    private static final Instant NOON = Instant.parse("2027-01-12T03:00:00Z");
    private static final long OPEN = NOON.minusSeconds(300).toEpochMilli();
    private static final Worker ACTOR = new Worker(7L, "nukumo", "none");
    private static final List<Worker> STAFF = List.of(ACTOR);
    private final InstagramOfficeClient office = mock(InstagramOfficeClient.class);
    private final InstagramCamera camera = mock(InstagramCamera.class);
    private final InstagramAutomation automation = mock(InstagramAutomation.class);
    private final InstagramService instagram = mock(InstagramService.class);
    @TempDir Path dir;

    @BeforeEach
    void setup() {
        when(office.enabled()).thenReturn(true);
        when(office.workers()).thenReturn(STAFF);
        when(instagram.usesRelay()).thenReturn(true);
        when(instagram.preview()).thenReturn(new InstagramService.Preview(true, "demo", InstagramService.RELAY));
        when(automation.status()).thenReturn(new InstagramAutomation.Status(true, "", NOON.toEpochMilli(),
                -1, 0, null, null, false, true, "", 0, OPEN, NOON.plusSeconds(840).toEpochMilli()));
    }

    private InstagramBackground job(String mode, Instant now) {
        automation.background = mode;
        return new InstagramBackground(office, camera, automation, instagram, mode, Clock.fixed(now, ZoneOffset.UTC), dir);
    }

    private void noSubmission() {
        verify(automation, never()).receive(any(), any(), any(), any(), any());
        verify(automation, never()).runBackgroundDue(anyLong(), any());
        verify(automation, never()).runDue();
        verify(instagram, never()).relayImage(any());
        verify(instagram, never()).publishPrepared(any());
    }

    private static byte[] jpeg() throws IOException {
        var out = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(320, 320, BufferedImage.TYPE_INT_RGB), "jpeg", out);
        return out.toByteArray();
    }

    @Test
    void 撮影時の写真と担当と受付開始時刻を引き継ぎ公開の直前にも在席を確認する() throws IOException {
        byte[] photo = jpeg();
        when(camera.capture(ACTOR, STAFF)).thenReturn(photo);
        job("publish", NOON).tick();

        var image = ArgumentCaptor.forClass(InputStream.class);
        var current = ArgumentCaptor.forClass(BooleanSupplier.class);
        var order = inOrder(camera, automation);
        order.verify(camera).capture(ACTOR, STAFF);
        order.verify(automation).receive(eq("demo"), eq("nukumo"), eq(7L), eq(OPEN), image.capture());
        order.verify(automation).runBackgroundDue(eq(OPEN), current.capture());
        assertThat(image.getValue().readAllBytes()).isEqualTo(photo);
        assertThat(current.getValue().getAsBoolean()).isTrue();
        when(office.workers()).thenReturn(List.of(new Worker(7L, "ren", "none")));
        assertThat(current.getValue().getAsBoolean()).isFalse();
        // 公開直前のAWSへの問い合わせ中に停止した場合も、公開に進まない。
        when(office.workers()).thenAnswer(call -> {
            Files.createFile(dir.resolve("STOP"));
            return STAFF;
        });
        assertThat(current.getValue().getAsBoolean()).isFalse();
    }

    @Test
    void 出勤者がいなければ撮影も送信もしない() {
        when(office.workers()).thenReturn(List.of());
        job("publish", NOON).tick();
        verify(office).workers();
        verifyNoInteractions(camera);
        noSubmission();
    }

    @Test
    void 撮影中に出勤者が増えれば担当が同じでも見送る() throws IOException {
        when(office.workers()).thenReturn(STAFF).thenReturn(List.of(ACTOR, new Worker(8L, "ren", "none")));
        when(camera.capture(ACTOR, STAFF)).thenReturn(jpeg());
        job("publish", NOON).tick();
        verify(camera).capture(ACTOR, STAFF);
        noSubmission();
    }

    @Test
    void 出勤状況の確認失敗時にローカルの座席を使わない() {
        when(office.workers()).thenThrow(new IllegalStateException());
        job("publish", NOON).tick();
        verify(office).workers();
        verifyNoInteractions(camera);
        noSubmission();
    }

    @Test
    void 撮影失敗時は送信しない() throws IOException {
        when(camera.capture(ACTOR, STAFF)).thenThrow(new IOException());
        job("publish", NOON).tick();
        verify(camera).capture(ACTOR, STAFF);
        noSubmission();
    }

    @Test
    void 写真の受付に失敗したら公開しない() throws IOException {
        when(camera.capture(ACTOR, STAFF)).thenReturn(jpeg());
        doThrow(new ApiException(409, "IG-SLOT")).when(automation).receive(any(), any(), any(), any(), any());
        job("publish", NOON).tick();
        verify(automation).receive(eq("demo"), eq("nukumo"), eq(7L), eq(OPEN), any());
        verify(automation, never()).runBackgroundDue(anyLong(), any());
    }

    @Test
    void 停止中はAWSにも問い合わせない() throws IOException {
        Files.createFile(dir.resolve("STOP"));
        job("publish", NOON).tick();
        verify(office, never()).workers();
        verifyNoInteractions(camera);
        noSubmission();
    }

    @ParameterizedTest
    @ValueSource(strings = {"2027-01-11T23:00:00Z", "2027-01-12T02:00:00Z", "2027-01-12T03:14:00Z", "2027-01-12T09:00:00Z"})
    void 営業時間外や正午の予定より前や締切後に撮影しない(String instant) {
        job("publish", Instant.parse(instant)).tick();
        verify(office, never()).workers();
        verifyNoInteractions(camera);
        noSubmission();
    }

    @Test
    void すでに写真を受け付けた枠は撮り直さない() {
        when(automation.status()).thenReturn(new InstagramAutomation.Status(true, "", NOON.toEpochMilli(),
                -1, 0, "nukumo", 7L, false, false, "", 0, OPEN, NOON.plusSeconds(840).toEpochMilli()));
        job("publish", NOON).tick();
        verify(office, never()).workers();
        verifyNoInteractions(camera);
        noSubmission();
    }

    @Test
    void 試写は同日一枚をローカルだけに保存する() throws IOException {
        when(instagram.preview()).thenReturn(new InstagramService.Preview(false, "", ""));
        when(instagram.usesRelay()).thenReturn(false);
        when(camera.capture(ACTOR, STAFF)).thenReturn(jpeg());
        job("preview", NOON.minusSeconds(4 * 3600)).tick();
        job("preview", NOON.plusSeconds(6 * 3600)).tick();
        verify(office, never()).workers();
        var preview = job("preview", NOON);
        preview.tick();
        preview.tick();
        verify(camera).capture(ACTOR, STAFF);
        assertThat(ImageIO.read(dir.resolve("preview.jpg").toFile()).getWidth()).isEqualTo(320);
        noSubmission();
    }

    @Test
    void 試写に公開アカウントを設定した場合や公開に中継を使わない場合は起動しない() {
        assertThatThrownBy(() -> job("preview", NOON)).isInstanceOf(IllegalStateException.class);
        when(instagram.usesRelay()).thenReturn(false);
        assertThatThrownBy(() -> job("publish", NOON)).isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(camera);
        noSubmission();
    }
}
