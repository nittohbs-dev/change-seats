package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import seatapp.service.InstagramTeam.Member;

class InstagramTeamTests {
    private static final long NINE = Instant.parse("2026-12-17T09:00:00+09:00").toEpochMilli();

    @Test
    void 同じアバターだけの勤務でも別の席へ分担し次の枠で交代する() {
        for (int size = 1; size <= 24; size++) {
            var staff = IntStream.rangeClosed(1, size).mapToObj(i -> new Member((long) i, "nukumo")).toList();
            var team = InstagramTeam.forSlot(staff, NINE);
            assertThat(InstagramTeam.forSlot(staff.reversed(), NINE + 13 * 60_000)).isEqualTo(team);
            assertThat(List.of(team.photographer(), team.writer(), team.publisher(), team.analyst()).stream().distinct())
                    .hasSize(Math.min(size, 4));
            if (size == 2) {
                assertThat(team.writer()).isEqualTo(team.publisher());
                assertThat(team.photographer()).isEqualTo(team.analyst());
            }
            if (size == 3) assertThat(team.analyst()).isEqualTo(team.writer());
            if (size < 5) assertThat(team.partner()).isNull();
            else assertThat(team.partner()).isNotNull().isNotIn(team.photographer(), team.writer(), team.publisher(), team.analyst());
            if (size > 1) {
                for (long ms : new long[] {3600000, 86400000})
                    assertThat(InstagramTeam.forSlot(staff, NINE + ms).photographer()).isNotEqualTo(team.photographer());
            }
        }
    }

    @Test
    void 同じキャラを兼ねる前に見た目の違うキャラを優先する() {
        var members = List.of(new Member(1L, "ren"), new Member(3L, "nukumo"), new Member(4L, "ren"),
                new Member(5L, "shizuku"), new Member(6L, "nukumo"), new Member(7L, "momone"));
        for (int hour = 0; hour < 9; hour++) {
            var team = InstagramTeam.forSlot(members, NINE + hour * 3600000L);
            assertThat(List.of(team.photographer(), team.writer(), team.publisher(), team.analyst()))
                    .extracting(Member::avatar).doesNotHaveDuplicates();
        }
    }
}
