/**
 * Açılış kontrolü: canlı ortamda eksik ortam değişkenlerini ve bozulacak özellikleri günlüğe yazar.
 * Uygulamayı durdurmaz; yalnızca uyarır.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  const required: [string, string][] = [
    ["APP_URL", "E-posta doğrulama ve şifre sıfırlama bağlantıları ile anket paylaşım adresleri yanlış (localhost) oluşturulur."],
    ["DATABASE_URL", "Veritabanına bağlanılamaz; sitenin tamamı çalışmaz."],
    ["AUTH_SECRET", "Oturum açma çalışmaz; IP özetleri de güvensiz biçimde hesaplanır."],
    ["CRON_SECRET", "Saklama süresi dolan yanıtları silen zamanlanmış görev (/api/cron/retention) çalışmaz."],
    ["SMTP_URL", "E-posta gönderilemez: üyelik doğrulama ve şifre sıfırlama e-postaları ulaşmaz."],
  ];
  for (const [name, effect] of required) {
    if (!process.env[name]?.trim()) console.error(`[açılış kontrolü] ${name} tanımlı değil. ${effect}`);
  }
}
