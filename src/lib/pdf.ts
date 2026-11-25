import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";

/*
 * PDF üretimi yoğun CPU ve bellek kullanır. 1 vCPU / 1 GB sunucuda aynı anda yalnızca bir PDF üretilir;
 * diğer istekler sırayla bekler.
 */
const MAX_CONCURRENT = 1;
let active = 0;
const waiting: (() => void)[] = [];

async function acquire() {
  if (active < MAX_CONCURRENT) {
    active++;
    return;
  }
  // Sıra gelince yuva, bırakan istek tarafından doğrudan devredilir (active değişmez)
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function release() {
  const next = waiting.shift();
  if (next) next();
  else active--;
}

export async function renderPdf(doc: Parameters<typeof renderToBuffer>[0]) {
  await acquire();
  try {
    return await renderToBuffer(doc);
  } finally {
    release();
  }
}
