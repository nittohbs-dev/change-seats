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
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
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
    private final Clock clock = mock(Clock.class);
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

    private InstagramBackground observing() {
        when(clock.withZone(ZoneId.of("Asia/Tokyo"))).thenReturn(clock);
        automation.background = "publish";
        return new InstagramBackground(office, camera, automation, instagram, "publish", clock, dir);
    }

    private void tickAt(InstagramBackground job, long secondsFromNoon) {
        var instant = NOON.plusSeconds(secondsFromNoon);
        when(clock.instant()).thenReturn(instant);
        when(clock.millis()).thenReturn(instant.toEpochMilli());
        job.tick();
    }

    private void noSubmission() {
        verify(automation, never()).receive(any(), any(), any(), any(), any());
        verify(automation, never()).runBackgroundDue(anyLong(), any(), any());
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
        var order = inOrder(instagram, camera, automation);
        order.verify(instagram).announce("nukumo", 7L, "CAPTURING");
        order.verify(camera).capture(ACTOR, STAFF);
        order.verify(automation).receive(eq("demo"), eq("nukumo"), eq(7L), eq(OPEN), image.capture());
        order.verify(automation).runBackgroundDue(eq(OPEN),
                eq(InstagramTeam.forSlot(List.of(new InstagramTeam.Member(ACTOR)), NOON.toEpochMilli())), current.capture());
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
    void 重複時だけ観測期間を維持して撮り直し公開処理は一度だけ() throws IOException {
        var job = observing();
        long now = NOON.toEpochMilli(), from = now - 120000;
        when(camera.capture(ACTOR, STAFF, from, now)).thenReturn(jpeg());
        when(camera.capture(ACTOR, STAFF, from, now, 1)).thenReturn(jpeg());
        doThrow(new ApiException(409, "IG-DUPLICATE")).doNothing()
                .when(automation).receive(any(), any(), any(), any(), any());
        tickAt(job, -120);
        tickAt(job, 0);
        verify(camera).capture(ACTOR, STAFF, from, now, 1);
        verify(automation, times(2)).receive(eq("demo"), eq("nukumo"), eq(7L), eq(OPEN), any());
        verify(automation).runBackgroundDue(eq(OPEN), any(), any());
    }

    @Test
    void 全候補が類似したら同じ枠の次の確認でも再試行しない() throws IOException {
        var job = job("publish", NOON);
        long now = NOON.toEpochMilli();
        when(camera.capture(ACTOR, STAFF)).thenReturn(jpeg());
        for (int i = 1; i <= 3; i++) when(camera.capture(ACTOR, STAFF, now, now, i)).thenReturn(jpeg());
        doThrow(new ApiException(409, "IG-DUPLICATE")).when(automation).receive(any(), any(), any(), any(), any());
        job.tick();
        job.tick();
        verify(camera).capture(ACTOR, STAFF);
        verify(automation, times(4)).receive(any(), any(), any(), any(), any());
        verify(automation, never()).runBackgroundDue(anyLong(), any(), any());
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
        verify(automation, never()).runBackgroundDue(anyLong(), any(), any());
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
    @ValueSource(strings = {"2027-01-11T23:00:00Z", "2027-01-12T01:59:59Z", "2027-01-12T03:14:00Z", "2027-01-12T09:00:00Z"})
    void 営業時間外や観測期間前や締切後に撮影しない(String instant) {
        job("publish", Instant.parse(instant)).tick();
        verify(office, never()).workers();
        verifyNoInteractions(camera);
        noSubmission();
    }

    @Test
    void 観測は二分以上空けて名簿だけを照会し順番を問わず最大一時間分を撮影に渡す() throws IOException {
        var job = observing();
        var roster = List.of(ACTOR, new Worker(8L, "ren", "none"), new Worker(9L, "shizuku", "chef"));
        when(office.workers()).thenReturn(roster.reversed()).thenReturn(roster);
        for (int i = -3600; i < 0; i += 30) tickAt(job, i);
        verify(office, times(30)).workers();
        verifyNoInteractions(camera);
        verify(instagram, never()).verify(any());
        verify(instagram, never()).refreshDue();
        noSubmission();
        long now = NOON.plusSeconds(30).toEpochMilli();
        when(camera.capture(any(), eq(roster), anyLong(), anyLong())).thenReturn(jpeg());
        tickAt(job, 30);
        var actor = ArgumentCaptor.forClass(Worker.class);
        verify(camera).capture(actor.capture(), eq(roster), eq(now - 3_600_000L), eq(now));
        assertThat(roster).contains(actor.getValue());
        verify(automation).receive(eq("demo"), eq(actor.getValue().avatar()), eq(actor.getValue().seatId()), eq(OPEN), any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"衣装", "分身", "席", "無人", "取得失敗", "停止", "別の枠"})
    void 観測が途切れたら同じ名簿に戻っても以前の時刻を使わない(String change) throws IOException {
        var job = observing();
        tickAt(job, -360);
        switch (change) {
            case "衣装" -> when(office.workers()).thenReturn(List.of(new Worker(7L, "nukumo", "chef"))).thenReturn(STAFF);
            case "分身" -> when(office.workers()).thenReturn(List.of(new Worker(7L, "ren", "none"))).thenReturn(STAFF);
            case "席" -> when(office.workers()).thenReturn(List.of(new Worker(8L, "nukumo", "none"))).thenReturn(STAFF);
            case "無人" -> when(office.workers()).thenReturn(List.of()).thenReturn(STAFF);
            case "取得失敗" -> when(office.workers()).thenThrow(new IllegalStateException()).thenReturn(STAFF);
            case "停止" -> Files.createFile(dir.resolve("STOP"));
            case "別の枠" -> {
                var original = automation.status();
                when(automation.status()).thenReturn(new InstagramAutomation.Status(true, "", NOON.toEpochMilli(),
                        -1, 0, null, null, false, true, "", 0, OPEN + 1, NOON.plusSeconds(840).toEpochMilli()))
                        .thenReturn(original);
            }
        }
        tickAt(job, -240);
        if (change.equals("停止")) Files.delete(dir.resolve("STOP"));
        tickAt(job, -120);
        when(camera.capture(eq(ACTOR), eq(STAFF), anyLong(), anyLong())).thenReturn(jpeg());
        tickAt(job, 0);
        verify(camera).capture(ACTOR, STAFF, NOON.minusSeconds(120).toEpochMilli(), NOON.toEpochMilli());
    }

    @Test
    void スリープ相当の空白をまたぐ場合は撮影時点だけを使う() throws IOException {
        var job = observing();
        tickAt(job, -181);
        when(camera.capture(ACTOR, STAFF)).thenReturn(jpeg());
        tickAt(job, 0);
        verify(camera).capture(ACTOR, STAFF);
        verify(camera, never()).capture(any(), any(), anyLong(), anyLong());
    }

    @Test
    void 撮影要求は席と分身と衣装と観測時刻に絞り未来や一時間を超す期間を拒否する() throws IOException {
        long now = System.currentTimeMillis();
        var frame = new ObjectMapper().readTree(InstagramCamera.frame(ACTOR, STAFF, now, now));
        assertThat(frame.size()).isEqualTo(5);
        var retry = new ObjectMapper().readTree(InstagramCamera.frame(ACTOR, STAFF, now, now, 2));
        assertThat(retry.path("retake").asInt()).isEqualTo(2);
        assertThatThrownBy(() -> InstagramCamera.frame(ACTOR, STAFF, now, now, 4)).isInstanceOf(IOException.class);
        assertThat(frame.path("fromMs").asLong()).isEqualTo(now);
        assertThat(frame.path("nowMs").asLong()).isEqualTo(now);
        assertThat(frame.path("workers").get(0).size()).isEqualTo(3);
        assertThatThrownBy(() -> InstagramCamera.frame(ACTOR, STAFF, now + 1, now)).isInstanceOf(IOException.class);
        assertThatThrownBy(() -> InstagramCamera.frame(ACTOR, STAFF, now, now + 60_000)).isInstanceOf(IOException.class);
        assertThatThrownBy(() -> InstagramCamera.frame(ACTOR, STAFF, now - 3_600_001L, now)).isInstanceOf(IOException.class);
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
    void 両オフィスの名簿をそのまま撮影に渡し隣り合う枠で撮影場所が交代する() throws IOException {
        var remote = new Worker(107L, "nukumo", "chef");
        var staff = List.of(ACTOR, remote);
        when(office.workers()).thenReturn(staff);
        when(instagram.preview()).thenReturn(new InstagramService.Preview(false, "", ""));
        when(instagram.usesRelay()).thenReturn(false);
        when(camera.capture(any(), eq(staff))).thenReturn(jpeg());
        job("preview", NOON).tick();
        job("preview", NOON.plusSeconds(3600)).tick();
        verify(camera).capture(ACTOR, staff);
        verify(camera).capture(remote, staff);
        noSubmission();
        long now = System.currentTimeMillis();
        var frame = new ObjectMapper().readTree(InstagramCamera.frame(remote, staff, now, now));
        assertThat(frame.path("seatId").asLong()).isEqualTo(107);
        assertThat(frame.path("workers").size()).isEqualTo(2);
        assertThatThrownBy(() -> InstagramCamera.frame(remote, List.of(remote, new Worker(25L, "ren", "none")), now, now))
                .isInstanceOf(IOException.class);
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
