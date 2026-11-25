import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { fail, ok, readJson } from "@/lib/api";
import { safeNext, sendVerification } from "@/lib/verify";
import { parseDemographics } from "@/lib/demographics";
import { clientIp, take } from "@/lib/rate-limit";

type Body = {
  name?: string; email?: string; password?: string; institution?: string; website?: string; kvkk?: boolean; privacy?: boolean; next?: string;
  participant?: boolean; age?: string | number; gender?: string; education?: string;
};

export async function POST(req: Request) {
  const b = await readJson<Body>(req);
  if (b.website) return ok(); // bot tuzağı
  // IP başına saatte en fazla 5 kayıt isteği (geçersiz ve yinelenen denemeler de sayılır)
  if (!take("register:" + clientIp(req), 5, 3600_000)) return fail(429, "Bu bağlantıdan çok sayıda kayıt denemesi yapıldı. Lütfen bir saat sonra yeniden deneyin.");
  // Katılımcı üyeliğinde ad soyad istenmez; yaş, cinsiyet ve eğitim durumu istenir.
  // Anket hazırlayan araştırmacı hesabında ad soyad raporlarda "Hazırlayan" olarak kullanılır.
  const participant = !!b.participant;
  const name = participant ? "" : String(b.name || "").trim().slice(0, 120);
  const email = String(b.email || "").trim().toLowerCase().slice(0, 200);
  const password = String(b.password || "");
  if (!participant && (name.length < 3 || !/\s/.test(name))) return fail(400, "Adınızı ve soyadınızı yazın.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, "Geçerli bir e-posta adresi girin.");
  if (password.length < 8) return fail(400, "Şifre en az 8 karakter olmalı.");
  const demo = participant ? parseDemographics(b) : null;
  if (demo && "error" in demo) return fail(400, demo.error!);
  if (!b.kvkk) return fail(400, "Devam etmek için KVKK Aydınlatma Metni'ni onaylamanız gerekir.");
  if (!b.privacy) return fail(400, "Devam etmek için Gizlilik Sözleşmesi'ni onaylamanız gerekir.");
  if (await prisma.user.findUnique({ where: { email } })) return fail(409, "Bu e-posta adresiyle kayıtlı bir hesap var. Giriş yapın veya şifrenizi sıfırlayın.");
  const now = new Date();
  const user = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash: await bcrypt.hash(password, 11),
      institution: participant ? "" : String(b.institution || "").trim().slice(0, 200),
      planId: "free",
      kvkkAcceptedAt: now,
      privacyAcceptedAt: now,
      ...(demo?.data ?? {}),
    },
  });
  // Hesap her durumda oluşur; e-posta gönderilemezse arayüz kullanıcıya "yeniden gönder"i önerir
  const emailSent = await sendVerification(user, safeNext(b.next))
    .then((r) => r.sent)
    .catch((e) => {
      console.error("Doğrulama e-postası gönderilemedi:", e);
      return false;
    });
  return ok({ ok: true, emailSent }, { status: 201 });
}
