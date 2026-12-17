package seatapp.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** 席。位置・向きなどの3D配置は web/office-seats.json（Blenderから書き出し）にあり、ここには席IDとグループだけ持つ。 */
@Entity
@Table(name = "seats")
public class Seat {
    public static final long CROWN_SEAT = 25L;

    @Id
    @Column(name = "seat_id")
    public Long seatId;

    @Column(name = "grp", length = 8, nullable = false)
    public String group;

    /** 専用席の持ち主。LINE WORKS 認証時に内部アカウント ID と紐付け、帰社後も残す。 */
    @Column(name = "reserved_for", length = 20)
    public String reservedFor;

    protected Seat() { }

    public Seat(Long seatId, String group) {
        this.seatId = seatId;
        this.group = group;
    }
}
