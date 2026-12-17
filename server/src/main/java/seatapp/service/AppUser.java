package seatapp.service;

import java.io.Serializable;
import java.time.Instant;

/** ログイン中の人（セッションに入る）。パスワードのハッシュは持たない。 */
public record AppUser(String accountId, boolean admin, String lineWorksId, Instant expiresAt) implements Serializable { }
