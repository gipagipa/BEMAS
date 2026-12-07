import { ChatMessage } from '../types';
import { getAuthToken } from './apiClient';
import {
  getGeminiApiKey,
  isGeminiLocalMode
} from './aiPreferences';

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
import {
  CURATED_RECIPES,
  getAvailableGeminiModel,
  hasRemoteAiCredentials,
  parseAiBackendError,
  cachedWorkingVersion,
  PREFERRED_GEMINI_MODELS,
  isNonEdibleItem,
  fetchWithTimeout,
  extractGeminiResponseText,
  setCachedWorkingModel,
  generateDynamicRecipes,
  isValidIngredient
} from './gemini';

export function isNonEdibleChatPrompt(prompt: string): boolean {
  if (typeof prompt !== 'string') return false;
  const sanitized = prompt
    .replace(
      /(?:di|dalam|isi|dari|ke|masuk|tanpa|simpan\s+di|suhu|laci)\s+(?:kulkas|lemari\s+(?:es|pendingin)|rumah|meja(?:\s+makan|\s+dapur)?|kantor)/gi,
      ' '
    )
    .replace(/\b(?:kulkas\s+saya|kulkas\s+rumah|lemari\s+pendingin|lemari\s+es)\b/gi, ' ')
    .replace(/(?:masak|makan|bahan|ada)\s+di\s+(?:rumah|kulkas|kantor)/gi, ' ')
    .replace(
      /(?:wadah|kantong|bungkus|botol|kotak\s+makan|pakai|dengan|menggunakan)\s+(?:plastik|kertas(?:\s+tisu|\s+roti|\s+nasi)?|kaca|keramik)/gi,
      ' '
    )
    .replace(/(?:kertas\s+tisu|tisu\s+dapur|(?:zat|sumber|kaya|tinggi)\s+besi)/gi, ' ')
    .replace(/(?:cuci\s+tangan|hilangkan\s+bau(?:\s+amis)?(?:\s+di\s+tangan)?)\s+(?:pakai|dengan)\s+sabun/gi, ' ');
  return isNonEdibleItem(sanitized);
}

/**
 * Pertanyaan saran awal untuk mempermudah pengguna berinteraksi dengan agen
 */
export const INITIAL_CHAT_SUGGESTIONS = [
  '💡 Ide resep dari bahan telur & tahu',
  '⚖️ Lebih hemat beli atau masak?',
  '🥗 Berapa estimasi kalori seporsi nasi goreng?',
  '❄️ Tips simpan sayuran agar tetap segar',
  '⏱️ Resep praktis bawah 15 menit'
];

/**
 * Helper untuk format waktu pesan obrolan (HH:mm)
 */
export function formatChatTime(date: Date = new Date()): string {
  return date.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

const RECIPE_QUERY_STOPWORDS = new Set([
  'apa',
  'dan',
  'mau',
  'ini',
  'itu',
  'yang',
  'ada',
  'bisa',
  'buat',
  'untuk',
  'dari',
  'dengan',
  'atau',
  'cara',
  'resep',
  'masak',
  'masakan',
  'makan',
  'makanan',
  'menu',
  'bahan',
  'ide',
  'saya',
  'aku',
  'kamu',
  'tolong',
  'dong',
  'bikin',
  'kasih',
  'pagi',
  'siang',
  'sore',
  'malam',
  'sarapan'
]);

function extractRecipeQueryWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/gi, ' ')
    .split(/\s+/)
    .map(w => w.trim())
    .filter(w => w.length > 2 && !RECIPE_QUERY_STOPWORDS.has(w));
}

const GENERIC_INGREDIENT_MODIFIERS = new Set([
  'putih',
  'sutra',
  'segar',
  'muda',
  'merah',
  'hijau',
  'kecil',
  'besar',
  'kupas',
  'potong',
  'cincang',
  'iris',
  'goreng',
  'rebus'
]);

const CULINARY_ACTION_WORDS = new Set([
  'goreng',
  'tumis',
  'rebus',
  'bakar',
  'kukus',
  'kuah',
  'pedas',
  'manis',
  'gurih',
  'enak',
  'praktis',
  'cepat',
  'kilat',
  'singkat',
  'menit',
  'bawah',
  'sehat',
  'diet',
  'sederhana',
  'rumahan',
  'spesial',
  'olah',
  'olahan'
]);

function normalizeMainIngredientTokens(ingredientName: string): string[] {
  const cleaned = ingredientName
    .toLowerCase()
    .replace(/\btel[uo]r\s+ayam\b/g, 'telur')
    .replace(/[^a-z0-9\s]+/gi, ' ')
    .split(/\s+/)
    .map(t => t.trim())
    .filter(t => t.length > 2 && !GENERIC_INGREDIENT_MODIFIERS.has(t));
  return cleaned;
}

function isMainIngredientCovered(mainIngredientName: string, promptWordSet: Set<string>): boolean {
  const tokens = normalizeMainIngredientTokens(mainIngredientName);
  if (tokens.length === 0) return false;
  return tokens.some(tok => {
    if (promptWordSet.has(tok)) return true;
    if (tok === 'telur' && promptWordSet.has('telor')) return true;
    if (tok === 'telor' && promptWordSet.has('telur')) return true;
    return false;
  });
}

export function matchCuratedRecipes(queryWords: string[]) {
  if (!Array.isArray(queryWords) || queryWords.length === 0) return [];
  const promptWordSet = new Set(queryWords.map(w => w.toLowerCase().trim()).filter(Boolean));

  return CURATED_RECIPES.map(recipe => {
    const mainItems =
      Array.isArray(recipe.detailedIngredients) && recipe.detailedIngredients.length > 0
        ? recipe.detailedIngredients.filter(item => item.isMain).map(item => item.name)
        : recipe.matchedIngredients;

    if (mainItems.length === 0) return null;

    const allMainCovered = mainItems.every(mainName =>
      isMainIngredientCovered(mainName, promptWordSet)
    );
    if (!allMainCovered) return null;

    const recipeWords = new Set(
      `${recipe.title} ${recipe.matchedIngredients.join(' ')} ${recipe.description}`
        .toLowerCase()
        .replace(/[^a-z0-9\s]+/gi, ' ')
        .split(/\s+/)
        .filter(Boolean)
    );
    const matchCount = queryWords.filter(w => recipeWords.has(w)).length;
    return { recipe, matchCount };
  })
    .filter((item): item is NonNullable<typeof item> => Boolean(item && item.matchCount > 0))
    .sort((a, b) => b.matchCount - a.matchCount)
    .map(item => item.recipe);
}

function parsePrepTimeMinutes(prepTime: string): number {
  const match = prepTime.match(/\d+/);
  return match ? parseInt(match[0], 10) : Number.POSITIVE_INFINITY;
}

/**
 * Mesin lokal cerdas (Smart Fallback Knowledge Engine)
 * Memastikan agen selalu dapat menjawab pertanyaan kuliner pengguna dengan cepat dan akurat
 * meskipun sedang offline atau belum memiliki Gemini API Key.
 */
export function getLocalAgentResponse(prompt: string): string {
  const cleanPrompt = prompt.toLowerCase().trim();

  // 0. Culinary Guardrail untuk benda non-pangan pada mode offline/fallback
  if (isNonEdibleChatPrompt(cleanPrompt)) {
    return (
      '🛡️ **Mohon maaf, benda tersebut bukan merupakan bahan makanan!**\n\n' +
      'Sebagai **Chef AI BEMAS**, saya hanya dapat meracik resep masakan dari bahan pangan yang aman dan layak dikonsumsi manusia. ' +
      'Coba sebutkan bahan dapur asli seperti *telur, tahu, tempe, ayam, atau sayuran*, ya!'
    );
  }

  // 1. Sapaan & Identitas (tanpa membajak query berniat kuliner)
  const hasCulinaryIntent =
    /\b(resep|masak|masakan|kalori|gizi|nutrisi|makan|sarapan|makanan|bahan|tips|simpan|awet|hemat|beli|kuliner|goreng|tumis|sup|thailand|telur|tahu|tempe|ayam|ikan|sayur|diet|protein|sehat|cepat|praktis|15\s*menit|menu|sambal|nasi|mie)\b/i.test(
      cleanPrompt
    );
  const isGreetingOrIdentity =
    /^(halo|hai|hei|hi|hello|selamat\s+(pagi|siang|sore|malam)|pagi|siang|malam)\b|siapa kamu|\bbantuan\b/i.test(
      cleanPrompt
    );

  if (isGreetingOrIdentity && !hasCulinaryIntent) {
    return (
      'Halo! Saya **Chef AI BEMAS** 🍳, asisten kuliner pribadi Anda di aplikasi BEMAS (Beli atau Masak).\n\n' +
      'Saya siap membantu Anda dengan:\n' +
      '• 🥘 **Rekomendasi Resep**: Ketik bahan yang ada di kulkas Anda (contoh: *telur, tahu, wortel*).\n' +
      '• ⚖️ **Dilema Masak vs Beli**: Analisis perbandingan biaya dan waktu.\n' +
      '• 🥗 **Informasi Gizi & Kalori**: Estimasi nutrisi hidangan favorit.\n' +
      '• 💡 **Tips Dapur Praktis**: Trik memasak dan cara menyimpan bahan makanan.\n\n' +
      'Apa yang ingin Anda masak atau ketahui hari ini?'
    );
  }

  const hasExplicitRecipeRequest = /\b(resep|bikin|olah|masak\s+apa|ide\s+masak)\b/i.test(cleanPrompt);
  const detectedFoodWords = extractRecipeQueryWords(cleanPrompt).filter(
    w => !['sehat', 'diet', 'budget', 'hemat', 'tips', 'trik', 'crispy', 'enak', 'praktis', 'cepat'].includes(w)
  );
  const shouldPrioritizeRecipe = hasExplicitRecipeRequest && detectedFoodWords.length > 0;

  // 2. Dilema Masak vs Beli (BEMAS Core Concept)
  if (
    !shouldPrioritizeRecipe &&
    (cleanPrompt.includes('beli atau masak') ||
      cleanPrompt.includes('masak atau beli') ||
      cleanPrompt.includes('lebih hemat') ||
      cleanPrompt.includes('hemat mana') ||
      cleanPrompt.includes('dilema') ||
      cleanPrompt.includes('murah mana') ||
      /\bbudget\b/i.test(cleanPrompt))
  ) {
    return (
      '⚖️ **Analisis Dilema BEMAS: Masak Sendiri vs Beli Jadi**\n\n' +
      'Berikut adalah panduan pertimbangannya:\n\n' +
      '1. **Kapan Lebih Hemat Masak Sendiri?**\n' +
      '   • Saat memasak untuk 2-4 porsi atau untuk stok makan seharian (bisa hemat **40% - 60%**).\n' +
      '   • Memakai bahan dasar fleksibel seperti telur, tahu, tempe, dan sayuran hijau.\n' +
      '   • Higienitas, takaran garam, dan minyak bisa Anda kontrol penuh.\n\n' +
      '2. **Kapan Lebih Bijak Beli di Luar?**\n' +
      '   • Saat porsi makan hanya 1 orang untuk hidangan berbumbu kompleks (misal: Rawon, Rendang, Soto Betawi) di mana membeli bumbu satuan justru lebih mahal.\n' +
      '   • Saat Anda memiliki tenggat waktu padat dan waktu memasak + mencuci alat makan bernilai lebih tinggi dari selisih harga makanan.\n\n' +
      '💡 *Tips BEMAS:* Cek tab **Kuliner** kami untuk menemukan warung makan terdekat yang terjangkau, atau tab **Resep AI** untuk meracik bahan yang sudah ada di rumah!'
    );
  }

  // 3. Kalori & Nutrisi
  if (
    !shouldPrioritizeRecipe &&
    (/\b(kalori|gizi|nutrisi|diet|protein|sehat)\b/i.test(cleanPrompt))
  ) {
    if (cleanPrompt.includes('nasi goreng')) {
      return (
        '🥗 **Estimasi Nilai Gizi: Seporsi Nasi Goreng (±250g)**\n\n' +
        '• **Kalori:** ± 380 - 450 kkal (tergantung pemakaian minyak & topping)\n' +
        '• **Protein:** 12 - 15 g (dengan 1 butir telur & suwiran ayam)\n' +
        '• **Karbohidrat:** 50 - 58 g\n' +
        '• **Lemak:** 14 - 18 g\n\n' +
        '💡 *Tips Lebih Sehat:* Kurangi pemakaian minyak saat menumis bumbu, gunakan wajan anti-lengket, dan tambahkan irisan sawi atau timun/tomat segar untuk meningkatkan asupan serat!'
      );
    }
    return (
      '🥗 **Panduan Ringkas Gizi & Kalori Bahan Populer:**\n\n' +
      '• **Telur Ayam (1 butir):** ± 74 kkal | Protein: 6.3 g | Lemak: 5 g\n' +
      '• **Tahu Putih (100g):** ± 78 kkal | Protein: 8 g | Karbohidrat: 2 g\n' +
      '• **Tempe Kedelai (100g):** ± 192 kkal | Protein: 19 g | Serat: 1.4 g\n' +
      '• **Dada Ayam Fillet (100g):** ± 165 kkal | Protein: 31 g | Lemak: 3.6 g\n' +
      '• **Nasi Putih (1 centong / 100g):** ± 130 kkal | Karbohidrat: 28 g\n\n' +
      '💡 Ingin resep seimbang dengan takaran gizi terukur? Coba menu cepat kami seperti *Tumis Tahu Telur* atau *Sup Ayam Bening*!'
    );
  }

  // 4. Tips Dapur & Penyimpanan (gunakan word boundary untuk 'trik' agar 'kompor listrik' tidak terbajak)
  if (
    !shouldPrioritizeRecipe &&
    /\b(simpan|awet|tahan\s+lama|meletup|tips|trik)\b/i.test(cleanPrompt)
  ) {
    return (
      '💡 **Tips Dapur Praktis dari Chef AI:**\n\n' +
      '1. **Menyimpan Tahu:** Rendam tahu dalam wadah berisi air matang bersih yang menutupi seluruh permukaan tahu. Simpan di kulkas dan ganti airnya tiap 1-2 hari agar tidak asam.\n' +
      '2. **Sayuran Hijau Awet:** Jangan dicuci sebelum masuk kulkas. Bungkus sayuran dengan kertas atau tisu dapur lalu simpan di kantong berlubang di laci kulkas bawah.\n' +
      '3. **Menggoreng Ikan/Ayam Tanpa Meletup:** Taburkan 1/2 sendok teh tepung terigu ke dalam minyak panas sebelum memasukkan ikan, atau pastikan permukaan bahan kering dari sisa air cuci.\n' +
      '4. **Mengupas Bawang Lebih Cepat:** Rendam bawang merah dalam air hangat selama 5-10 menit sebelum dikupas, kulit ari akan lepas dengan sangat mudah.'
    );
  }

  // 5. Rekomendasi Resep Cepat (< 15 Menit)
  const isFastRecipeQuery =
    /\b(15\s*menit|cepat|kilat|praktis|singkat)\b/i.test(cleanPrompt);

  if (isFastRecipeQuery) {
    const queryWords = extractRecipeQueryWords(cleanPrompt).filter(
      w => !CULINARY_ACTION_WORDS.has(w)
    );
    const extractedFastIngredients = queryWords.filter(w => isValidIngredient(w));
    const curatedFastMatches =
      extractedFastIngredients.length > 0
        ? matchCuratedRecipes(extractedFastIngredients).filter(
            r => parsePrepTimeMinutes(r.prepTime) <= 15
          )
        : CURATED_RECIPES.filter(r => parsePrepTimeMinutes(r.prepTime) <= 15);

    const fastRecipes =
      curatedFastMatches.length > 0
        ? curatedFastMatches
        : extractedFastIngredients.length > 0
        ? generateDynamicRecipes(extractedFastIngredients).filter(
            r => parsePrepTimeMinutes(r.prepTime) <= 15
          )
        : [];

    if (fastRecipes.length > 0) {
      const listText = fastRecipes
        .map(
          (recipe, idx) =>
            `${idx + 1}. **${recipe.title}** (${recipe.prepTime} • ${recipe.difficulty})\n` +
            `   • Bahan utama: ${recipe.matchedIngredients.join(', ')}\n` +
            `   • ${recipe.description}`
        )
        .join('\n\n');

      const topFast = fastRecipes[0];
      return (
        `⏱️ **Rekomendasi Resep Praktis (≤ 15 Menit)**\n\n` +
        `Berikut pilihan menu cepat dan lezat yang siap dalam 15 menit:\n\n` +
        `${listText}\n\n` +
        `💡 *Tips Koki (${topFast.title}):* ${topFast.tips || 'Siapkan semua bahan dan bumbu sebelum memanaskan wajan agar memasak lebih cepat.'}`
      );
    }
  }

  // 6. Pencocokan Resep berdasarkan kata kunci bahan (semua bahan utama harus tercakup)
  const queryWords = extractRecipeQueryWords(cleanPrompt);
  const extractedIngredients = queryWords.filter(
    w => !CULINARY_ACTION_WORDS.has(w) && isValidIngredient(w)
  );
  const matchedRecipes = matchCuratedRecipes(
    extractedIngredients.length > 0 ? extractedIngredients : queryWords
  );

  if (matchedRecipes.length > 0) {
    const topRecipe = matchedRecipes[0];
    const ingrList = topRecipe.detailedIngredients
      ? topRecipe.detailedIngredients.map(i => `  • ${i.name} (${i.amount})`).join('\n')
      : topRecipe.matchedIngredients.map(i => `  • ${i}`).join('\n');

    return (
      `🍳 **Rekomendasi Resep Spesial: ${topRecipe.title}**\n\n` +
      `${topRecipe.description}\n\n` +
      `⏱️ **Waktu Persiapan:** ${topRecipe.prepTime} | 📊 **Kesulitan:** ${topRecipe.difficulty}\n\n` +
      `📋 **Bahan Utama & Takaran:**\n${ingrList}\n\n` +
      `🔥 **Langkah Memasak:**\n` +
      topRecipe.steps.map((s, idx) => `  ${idx + 1}. ${s}`).join('\n') +
      `\n\n💡 *Tips Koki:* ${topRecipe.tips || 'Masak dengan api sedang agar matang merata.'}\n\n` +
      (topRecipe.nutritionFacts
        ? `🥗 *Nilai Gizi:* ${topRecipe.nutritionFacts.calories} kkal | Protein ${topRecipe.nutritionFacts.protein} | Karbohidrat ${topRecipe.nutritionFacts.carbs}`
        : '')
    );
  }

  // 6b. Synthesizer dinamis bila pengguna menyebut bahan dapur yang belum tercakup penuh oleh resep kurasi
  if (extractedIngredients.length > 0 && hasCulinaryIntent) {
    const dynamicList = generateDynamicRecipes(extractedIngredients);
    if (dynamicList.length > 0) {
      const topDynamic = dynamicList[0];
      return (
        `🍳 **Rekomendasi Resep Spesial: ${topDynamic.title}**\n\n` +
        `${topDynamic.description}\n\n` +
        `⏱️ **Waktu Persiapan:** ${topDynamic.prepTime} | 📊 **Kesulitan:** ${topDynamic.difficulty}\n\n` +
        `🔥 **Langkah Memasak:**\n` +
        topDynamic.steps.map((s, idx) => `  ${idx + 1}. ${s}`).join('\n') +
        `\n\n💡 *Tips Koki:* ${topDynamic.tips || 'Masak dengan api sedang agar bumbu meresap sempurna.'}`
      );
    }
  }

  // 7. Tanggapan Umum Relevan
  const safeDisplayPrompt = prompt.replace(/[*_\r\n]+/g, ' ').trim();
  return (
    `Terima kasih atas pertanyaannya! 👩‍🍳\n\n` +
    `Untuk pertanyaan mengenai: *"${safeDisplayPrompt}"*,\n` +
    `Saya dapat membantu merekomendasikan variasi menu, langkah memasak, atau perbandingan budget belanja bahan vs membeli di warung/restoran.\n\n` +
    `Coba sebutkan bahan masakan yang sedang Anda miliki di rumah (misal: *telur, bawang putih, kecap, cabai*), dan saya akan siapkan resep terbaik untuk Anda!`
  );
}

/**
 * Mengirim pesan ke Chef AI (dengan integrasi Gemini API jika API key tersedia,
 * atau Smart Fallback jika offline/kunci belum diset).
 */
export interface AgentChatReply {
  text: string;
  source: 'gemini' | 'local';
  notice?: string;
}

export async function sendAgentMessageDetailed(
  userPrompt: string,
  history: ChatMessage[] = []
): Promise<AgentChatReply> {
  if (typeof userPrompt !== 'string') {
    return {
      text: 'Silakan ketik pertanyaan atau bahan makanan yang ingin Anda tanyakan.',
      source: 'local'
    };
  }
  const trimmed = userPrompt.trim().slice(0, 2000);
  if (!trimmed) {
    return {
      text: 'Silakan ketik pertanyaan atau bahan makanan yang ingin Anda tanyakan.',
      source: 'local'
    };
  }

  if (isNonEdibleChatPrompt(trimmed)) {
    return { text: getLocalAgentResponse(trimmed), source: 'local' };
  }

  const apiKey = getGeminiApiKey();
  const { canCall: canCallRemoteAi, missingAuthForServerKey } = hasRemoteAiCredentials(apiKey);
  let fallbackNotice: string | undefined;

  if (!canCallRemoteAi) {
    if (missingAuthForServerKey) {
      fallbackNotice =
        'Masuk akun BEMAS atau atur API Key pribadi untuk respons Live Gemini AI; saat ini memakai mode lokal.';
    } else if (isGeminiLocalMode()) {
      fallbackNotice = 'Mode Lokal aktif — dijawab oleh engine deterministik Chef BEMAS.';
    }
  }

  // Jika ada Gemini API Key atau sesi login + kunci server aktif, gunakan model Gemini Flash
  if (canCallRemoteAi) {
    const preferredModel = await getAvailableGeminiModel(apiKey);
    const candidateModels = [
      preferredModel,
      ...PREFERRED_GEMINI_MODELS.filter(m => m !== preferredModel)
    ];

    const systemInstructionText =
      `Anda adalah "Chef AI BEMAS", asisten kuliner pribadi cerdas dan ramah dalam aplikasi BEMAS (Beli atau Masak).\n` +
      `Jawablah dengan gaya bahasa Indonesia yang ramah, santun, jelas, dan berorientasi pada kemudahan memasak di rumah, pemilihan kuliner lokal, perbandingan belanja vs masak (dilema BEMAS), serta kesehatan/nilai gizi.\n\n` +
      `PENTING (CULINARY GUARDRAIL): Jika pengguna bertanya resep atau cara memasak dari barang yang jelas BUKAN bahan makanan (seperti kendaraan, tipe motor/mobil, suku cadang, barang elektronik, bahan kimia/berbahaya, atau benda mati), tolaklah dengan sopan dan ramah (bisa dengan sedikit sentuhan humor koki) bahwa benda tersebut tidak dapat dimasak atau dimakan.`;

    const recentTurns = (Array.isArray(history) ? history : [])
      .filter(
        msg =>
          msg &&
          msg.id !== 'msg-welcome-0' &&
          typeof msg.text === 'string' &&
          msg.text.trim().length > 0 &&
          !msg.text.startsWith('Maaf, terjadi kendala')
      )
      .slice(-6)
      .map(msg => ({
        role: msg.sender === 'user' ? ('user' as const) : ('model' as const),
        parts: [{ text: msg.text.trim().slice(0, 2000) }]
      }));

    // Pastikan giliran percakapan bergantian rapi & diawali oleh 'user'
    const contents: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];
    for (const turn of recentTurns) {
      if (contents.length === 0 && turn.role === 'model') {
        continue;
      }
      const last = contents[contents.length - 1];
      if (last && last.role === turn.role) {
        last.parts[0].text = `${last.parts[0].text}\n${turn.parts[0].text}`;
      } else {
        contents.push({ role: turn.role, parts: [{ text: turn.parts[0].text }] });
      }
    }

    const lastContent = contents[contents.length - 1];
    if (lastContent && lastContent.role === 'user') {
      if (lastContent.parts[0].text !== trimmed) {
        lastContent.parts[0].text = `${lastContent.parts[0].text}\n${trimmed}`;
      }
    } else {
      contents.push({
        role: 'user',
        parts: [{ text: trimmed }]
      });
    }

    const payload = {
      systemInstruction: {
        parts: [{ text: systemInstructionText }]
      },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 1024
      }
    };

    for (const targetModel of candidateModels) {
      try {
        const authToken = getAuthToken();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json'
        };
        if (apiKey) {
          headers['x-goog-api-key'] = apiKey;
        }
        if (authToken) {
          headers['Authorization'] = `Bearer ${authToken}`;
        }
        const response = await fetchWithTimeout(
          `${API_BASE}/api/v1/ai/generate`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: targetModel,
              version: cachedWorkingVersion || 'v1beta',
              systemInstruction: payload.systemInstruction,
              contents: payload.contents,
              generationConfig: payload.generationConfig
            })
          },
          15000
        );

        if (response.ok) {
          const data = await response.json();
          const candidateText = extractGeminiResponseText(data);
          if (candidateText) {
            setCachedWorkingModel(targetModel);
            return { text: candidateText, source: 'gemini' };
          }
        }

        const { message: errMsg, code: errCode } = await parseAiBackendError(response);
        if (response.status === 401 || errCode === 'AUTH_REQUIRED') {
          fallbackNotice = errMsg || 'Masuk akun BEMAS atau atur API Key pribadi untuk respons Live Gemini AI.';
          break;
        }
        if (response.status === 429 && errCode === 'AI_QUOTA_EXCEEDED') {
          fallbackNotice = errMsg || 'Kuota AI harian tercapai; beralih ke jawaban engine lokal BEMAS.';
          break;
        }
        if (response.status === 503 && errCode === 'NO_API_KEY') {
          fallbackNotice = errMsg;
          break;
        }

        if (response.status === 503 || response.status === 404 || response.status === 429) {
          continue;
        }
        fallbackNotice = 'Live Gemini AI sedang sibuk — beralih ke engine lokal deterministik.';
        break;
      } catch (err) {
        if (
          err instanceof TypeError ||
          (err instanceof Error && err.name === 'AbortError')
        ) {
          fallbackNotice = 'Koneksi ke Live Gemini AI habis waktu — beralih ke engine lokal deterministik.';
          break;
        }
      }
    }
  }

  // Gunakan Smart Knowledge Engine lokal yang handal
  return {
    text: getLocalAgentResponse(trimmed),
    source: 'local',
    ...(fallbackNotice ? { notice: fallbackNotice } : {})
  };
}

export async function sendAgentMessage(
  userPrompt: string,
  history: ChatMessage[] = []
): Promise<string> {
  const reply = await sendAgentMessageDetailed(userPrompt, history);
  return reply.text;
}
