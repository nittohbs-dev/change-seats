package seatapp.service;

import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import seatapp.service.InstagramOfficeClient.Worker;

/** 予約投稿と定時計測は別々に起動する。同じ出勤者・同じ時間帯なら、どちらが先でも同じ分担にする。 */
record InstagramTeam(Member photographer, Member writer, Member publisher, Member analyst, Member partner) {
    record Member(Long seatId, String avatar) {
        Member(Worker worker) { this(worker.seatId(), worker.avatar()); }
    }

    static InstagramTeam forSlot(List<Member> members, long at) {
        if (members.isEmpty()) throw new IllegalArgumentException("出勤者が必要です");
        var hour = Instant.ofEpochMilli(at).atZone(ZoneId.of("Asia/Tokyo"));
        var order = new ArrayList<>(members);
        // 両方に出勤者がいる時は各オフィスの席順を交ぜる（1, 101, 2, 102, …）。
        order.sort(Comparator.comparingLong((Member m) -> m.seatId() % 100).thenComparing(Member::seatId));
        // 毎時運用中は時間ごと、正午のみの運用でも日ごとに、撮影の先頭を1席ずつ進める。
        Collections.rotate(order, -Math.floorMod(hour.toLocalDate().toEpochDay() + hour.getHour(), order.size()));
        // 同じ見た目の分身が複数いれば、まず違うキャラを優先する。全員同じキャラでも席単位で分担。
        var avatars = new HashSet<String>();
        var team = new ArrayList<Member>();
        for (var member : order) if (avatars.add(member.avatar())) team.add(member);
        for (var member : order) if (!team.contains(member)) team.add(member);
        var photo = team.getFirst();
        var writer = team.size() >= 2 ? team.get(1) : photo;
        var publisher = team.size() >= 3 ? team.get(2) : writer;
        var analyst = team.size() >= 4 ? team.get(3) : team.size() == 3 ? writer : photo;
        return new InstagramTeam(photo, writer, publisher, analyst, team.size() >= 5 ? team.get(4) : null);
    }
}
