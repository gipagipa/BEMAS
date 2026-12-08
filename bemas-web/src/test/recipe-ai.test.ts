import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  addIngredientsToList,
  analyzeIngredientsFreshnessAndShelfLife,
  filterRecipesByCategory,
  generateRecipesWithAI,
  getRecipeCacheKey,
  isValidIngredient,
  sanitizeIngredient,
  isNonEdibleItem,
  CulinaryGuardrailError,
  extractIngredientsFromPrompt,
  generateIngredientImageWithAI,
  detectIngredientsFromImage,
  detectAndGenerateRecipesFromImage,
  buildIngredientSceneSvgDataUrl,
  ensureRecipeDetails,
  isGenericCameraFileName,
  fetchWithTimeout,
  validateGeminiApiKey,
  getLastAiFallbackNotice,
  CURATED_RECIPES
} from '../services/gemini';
import {
  getUserGeminiApiKey,
  setGeminiLocalMode,
  setServerGeminiConfigured
} from '../services/aiPreferences';
import { estimateIngredientPriceIdr, evaluateBuyVsCook } from '../utils/bemasDecision';
import { INITIAL_PLACES } from '../data/initialPlaces';
import { storage, STORAGE_KEYS } from '../services/storage';

describe('SDD & TDD Suite 2: Rekomendasi Resep Berbasis Bahan AI (FR-03 / UC-03)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  describe('Validasi, Sanitasi, & Deduplikasi Bahan Makanan', () => {
    it('harus memvalidasi bahan makanan yang sah dan menolak input tidak valid/XSS', () => {
      expect(isValidIngredient('Telur Ayam')).toBe(true);
      expect(isValidIngredient('Tahu')).toBe(true);

      // Edge cases: kosong, angka saja, 1 huruf, simbol saja
      expect(isValidIngredient('')).toBe(false);
      expect(isValidIngredient('   ')).toBe(false);
      expect(isValidIngredient('a')).toBe(false);
      expect(isValidIngredient('12345')).toBe(false);
      expect(isValidIngredient('!@#$%')).toBe(false);

      expect(sanitizeIngredient('<img src=x onerror=alert(1)>Bawang Putih')).toBe('Bawang Putih');
    });

    it('harus mendukung penambahan beberapa bahan sekaligus dengan pemisah koma dan menolak duplikat case-insensitive', () => {
      const initial = ['Telur Ayam'];

      // Tambah beberapa bahan dipisahkan koma
      const multi = addIngredientsToList(initial, 'Tahu Putih, Bawang Putih,  Wortel ');
      expect(multi.error).toBeUndefined();
      expect(multi.added).toEqual(['Tahu Putih', 'Bawang Putih', 'Wortel']);
      expect(multi.updated).toHaveLength(4);

      // Coba tambahkan bahan duplikat dengan huruf kecil/besar berbeda
      const dup = addIngredientsToList(multi.updated, 'tahu putih');
      expect(dup.duplicate).toBe(true);
      expect(dup.added).toHaveLength(0);
      expect(dup.error).toBe('Bahan makanan tersebut sudah ada di dalam daftar');
    });

    it('harus mengembalikan pesan error jika input bahan kosong atau hanya berisi angka', () => {
      const emptyRes = addIngredientsToList(['Telur'], '   ');
      expect(emptyRes.error).toBe('Masukkan nama bahan makanan terlebih dahulu');

      const invalidRes = addIngredientsToList(['Telur'], '99999');
      expect(invalidRes.error).toBe('Nama bahan makanan tidak valid (minimal 2 huruf)');
    });

    it('Culinary Guardrail: harus mendeteksi dan menolak barang non-pangan (kendaraan, suku cadang, elektronik, material)', () => {
      expect(isNonEdibleItem('mio karbu')).toBe(true);
      expect(isNonEdibleItem('beat')).toBe(true);
      expect(isNonEdibleItem('vario')).toBe(true);
      expect(isNonEdibleItem('gerinda')).toBe(true);
      expect(isNonEdibleItem('semen')).toBe(true);
      expect(isNonEdibleItem('laptop')).toBe(true);

      // Bahan makanan asli tidak boleh tertolak
      expect(isNonEdibleItem('telur')).toBe(false);
      expect(isNonEdibleItem('tahu sutra')).toBe(false);
      expect(isNonEdibleItem('ikan bandeng')).toBe(false);
      expect(isNonEdibleItem('lemon tea')).toBe(false);

      const rejectRes = addIngredientsToList(['Telur'], 'mio karbu');
      expect(rejectRes.error).toContain("bukan merupakan bahan makanan");
      expect(rejectRes.added).toHaveLength(0);
    });
  });

  describe('UC-03 Normal Flow, Exceptional Flows, & Prompt Caching (SDD 3.3.1)', () => {
    it('Exceptional Flow 1a (Input Kosong): harus menolak pencarian resep jika daftar bahan kosong', async () => {
      await expect(generateRecipesWithAI([])).rejects.toThrow(
        'Silakan masukkan minimal satu bahan makanan'
      );

      await expect(generateRecipesWithAI(['   ', '123'])).rejects.toThrow(
        'Silakan masukkan minimal satu bahan makanan'
      );
    });

    it('Culinary Guardrail: harus menolak generateRecipesWithAI jika diinput bahan non-makanan', async () => {
      await expect(
        generateRecipesWithAI(['mio karbu', 'beat'])
      ).rejects.toThrow(CulinaryGuardrailError);

      await expect(
        generateRecipesWithAI(['telur', 'gerinda'])
      ).rejects.toThrow(/bukan merupakan bahan makanan/i);
    });

    it('Culinary Guardrail: harus menangani penolakan AI Gemini saat input lolos filter awal tetapi ditolak AI', async () => {
      storage.setGeminiApiKey('AIzaSyDummyKeyForTest');
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      rejected: true,
                      reason: 'Mohon maaf, larper bukan merupakan bahan makanan yang dapat diolah.'
                    })
                  }
                ]
              }
            }
          ]
        })
      } as Response);

      await expect(
        generateRecipesWithAI(['larper'])
      ).rejects.toThrow('Mohon maaf, larper bukan merupakan bahan makanan yang dapat diolah.');
    });

    it('Normal Flow (Fallback Cerdas): menghasilkan rekomendasi resep terstruktur sesuai bahan dapur', async () => {
      const recipes = await generateRecipesWithAI(['Tahu Putih', 'Telur Ayam', 'Kecap']);

      expect(recipes.length).toBeGreaterThan(0);
      expect(recipes[0].title).toContain('Tumis Tahu Telur');
      expect(recipes[0].steps.length).toBeGreaterThan(0);
      expect(recipes[0].matchedIngredients).toEqual(['Tahu Putih', 'Telur Ayam', 'Kecap']);
    });

    it('Implementation Issue (Caching SDD 3.3.1): menghasilkan kunci cache identik untuk urutan bahan berbeda dan menyimpan hasil ke cache', async () => {
      const key1 = getRecipeCacheKey(['Telur Ayam', 'Tahu Putih', 'Bawang']);
      const key2 = getRecipeCacheKey(['bawang', 'TELUR AYAM', 'tahu putih', 'telur ayam']);
      expect(key1).toBe(key2);

      storage.setGeminiApiKey('AIzaSyDummyKeyForTest');
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      {
                        title: 'Orak-Arik Telur Bawang Spesial AI',
                        description: 'Orak-arik telur bawang harum buatan AI.',
                        matchedIngredients: ['Telur Ayam', 'Bawang'],
                        additionalIngredients: ['Garam'],
                        prepTime: '10 Menit',
                        difficulty: 'Mudah',
                        servings: 1,
                        steps: ['Panaskan wajan', 'Masak telur dan bumbu']
                      }
                    ])
                  }
                ]
              }
            }
          ]
        })
      } as Response);

      // Panggilan pertama memanggil API Gemini
      const firstCall = await generateRecipesWithAI(['Telur Ayam', 'Bawang']);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(firstCall[0].title).toBe('Orak-Arik Telur Bawang Spesial AI');
      expect(firstCall[0].source).toBe('AI-Generated');

      // Panggilan kedua dengan urutan/huruf berbeda harus mengambil langsung dari cache tanpa memanggil API lagi
      const secondCall = await generateRecipesWithAI(['bawang', 'TELUR AYAM']);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(secondCall[0].title).toBe('Orak-Arik Telur Bawang Spesial AI');
    });

    it('Strict Ingredient Matching: input hanya Tahu Putih tidak boleh memunculkan Telur, dan halusinasi AI berbahan asing disaring', async () => {
      const tofuOnly = await generateRecipesWithAI(['Tahu Putih']);
      expect(tofuOnly.length).toBeGreaterThan(0);
      tofuOnly.forEach(recipe => {
        expect(recipe.title.toLowerCase()).not.toContain('telur');
        const allItems = [...recipe.matchedIngredients, ...recipe.additionalIngredients].join(' ').toLowerCase();
        expect(allItems).not.toMatch(/\btelur\b/);
      });

      storage.setGeminiApiKey('AIzaSyDummyKeyForTest');
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      {
                        title: 'Sup Ayam Jagung Spesial',
                        description: 'Resep halusinasi yang menyisipkan ayam dan jagung.',
                        matchedIngredients: ['Tahu Putih', 'Dada Ayam'],
                        additionalIngredients: ['Jagung Manis'],
                        prepTime: '15 Menit',
                        difficulty: 'Mudah',
                        servings: 2,
                        steps: ['Rebus ayam dan jagung bersama tahu.']
                      }
                    ])
                  }
                ]
              }
            }
          ]
        })
      } as Response);

      const guardedResult = await generateRecipesWithAI(['Tahu Putih', 'Cabai']);
      expect(guardedResult.length).toBeGreaterThan(0);
      expect(guardedResult[0].title.toLowerCase()).not.toContain('ayam');
    });

    it('Exceptional Flow 3a (Koneksi API Gagal): menangani error API dengan lemparan error pada strictApi atau fallback lokal', async () => {
      storage.setGeminiApiKey('AIzaSyBrokenKey');
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network timeout'));

      // Mode strictApi melempar pesan sesuai UC-03 Langkah 3a
      await expect(
        generateRecipesWithAI(['Telur Ayam'], { strictApi: true })
      ).rejects.toThrow(
        'Gagal terhubung ke layanan rekomendasi, silakan coba beberapa saat lagi'
      );

      // Mode standar beralih ke fallback AI engine agar pengguna tetap terlayani
      const fallback = await generateRecipesWithAI(['Telur Ayam', 'Wortel']);
      expect(fallback.length).toBeGreaterThan(0);
      expect(fallback[0].source).toBe('AI-Generated');
      expect(fallback[0].engineName).toBe('BEMAS Generative Culinary Engine');
    });

    it('harus meracik resep olahan Tempe secara dinamis saat pengguna memasukkan bahan Tempe', async () => {
      const tempeRecipes = await generateRecipesWithAI(['Tempe']);

      expect(tempeRecipes.length).toBeGreaterThanOrEqual(3);
      expect(tempeRecipes[0].title).toContain('Orek Tempe');
      expect(tempeRecipes[0].steps.some(st => st.toLowerCase().includes('tempe'))).toBe(true);
      expect(tempeRecipes[0].tips?.toLowerCase()).toContain('tempe');
      expect(tempeRecipes[0].source).toBe('AI-Generated');
      expect(tempeRecipes[0].engineName).toBe('BEMAS Generative Culinary Engine');
      expect(tempeRecipes[1].title).toContain('Tempe Mendoan');
      expect(tempeRecipes[2].title).toContain('Sambal Tempe Penyet');
    });

    it('harus menyusun resep dinamis kontekstual untuk kombinasi bahan bebas apa pun (Universal Synthesizer)', async () => {
      const customRecipes = await generateRecipesWithAI(['Kentang', 'Sosis']);

      expect(customRecipes.length).toBeGreaterThanOrEqual(3);
      expect(customRecipes[0].title).toContain('Kentang');
      expect(customRecipes[0].steps.some(st => st.includes('Kentang'))).toBe(true);
      expect(customRecipes[0].source).toBe('AI-Generated');
    });

    it('Input 2 Bahan Saja: tidak boleh mewajibkan saus tiram, kecap, tepung, atau bahan non-dasar di luar input pengguna', async () => {
      const twoIngRecipes = await generateRecipesWithAI(['Kentang', 'Sosis']);
      const forbiddenExtras = /saus tiram|kecap|tepung|terasi|daun bawang|seledri|bawang goreng|kaldu jamur|kaldu bubuk|cabai/i;

      twoIngRecipes.forEach(recipe => {
        expect(recipe.additionalIngredients.join(' ')).not.toMatch(forbiddenExtras);
        expect(recipe.steps.join(' ')).not.toMatch(forbiddenExtras);
        const nonBasicDetailed = (recipe.detailedIngredients || []).filter(
          d => d.isMain === false
        );
        expect(nonBasicDetailed.map(d => d.name).join(' ')).not.toMatch(forbiddenExtras);
      });

      const tempeTahuRecipes = await generateRecipesWithAI(['Tempe', 'Tahu Putih']);
      tempeTahuRecipes.forEach(recipe => {
        expect(recipe.additionalIngredients.join(' ')).not.toMatch(forbiddenExtras);
        expect(recipe.steps.join(' ')).not.toMatch(forbiddenExtras);
        expect(recipe.steps.join(' ').toLowerCase()).toContain('tahu');
      });
    });

    it('harus menyaring resep berdasarkan kategori dengan benar (mendukung label dengan maupun tanpa emoji)', () => {
      const all = filterRecipesByCategory(CURATED_RECIPES, 'Semua Resep');
      expect(all).toHaveLength(CURATED_RECIPES.length);

      const sehatEmoji = filterRecipesByCategory(CURATED_RECIPES, '🥗 Sehat & Sayur');
      const sehatPlain = filterRecipesByCategory(CURATED_RECIPES, 'Sehat & Sayur');
      expect(sehatEmoji.length).toBeGreaterThan(0);
      expect(sehatPlain).toEqual(sehatEmoji);
      expect(sehatPlain.every(r => r.categoryTags?.includes('🥗 Sehat & Sayur'))).toBe(true);

      const cepatPlain = filterRecipesByCategory(CURATED_RECIPES, 'Menu Cepat (< 20 Mnt)');
      expect(cepatPlain.length).toBeGreaterThan(0);

      const rumahanPlain = filterRecipesByCategory(CURATED_RECIPES, 'Masakan Rumahan');
      expect(rumahanPlain.length).toBeGreaterThan(0);
      expect(rumahanPlain.every(r => r.categoryTags?.includes('🏠 Masakan Rumahan'))).toBe(true);

      const hematPlain = filterRecipesByCategory(CURATED_RECIPES, 'Hemat / Tanggal Tua');
      expect(hematPlain.length).toBeGreaterThan(0);
      expect(hematPlain.every(r => r.categoryTags?.includes('💰 Hemat / Tanggal Tua'))).toBe(true);

      const slowCookRecipe = {
        ...CURATED_RECIPES[0],
        id: 'rec-slow-cook',
        prepTime: '1 Jam 30 Menit',
        categoryTags: undefined
      };
      expect(filterRecipesByCategory([slowCookRecipe], 'Menu Cepat (< 20 Mnt)')).toHaveLength(0);
    });

    it('Chatbot Redesign: harus menjamin setiap resep memiliki detail takaran bahan rinci dan informasi nilai gizi', () => {
      CURATED_RECIPES.forEach(r => {
        expect(r.detailedIngredients).toBeDefined();
        expect(r.detailedIngredients!.length).toBeGreaterThan(0);
        r.detailedIngredients!.forEach(ing => {
          expect(ing.name).toBeTruthy();
          expect(ing.amount).toBeTruthy();
        });

        expect(r.nutritionFacts).toBeDefined();
        expect(r.nutritionFacts!.calories).toBeGreaterThan(0);
        expect(r.nutritionFacts!.protein).toBeTruthy();
        expect(r.nutritionFacts!.carbs).toBeTruthy();
        expect(r.nutritionFacts!.fat).toBeTruthy();
      });
    });
  });

  describe('AI Visual Studio: Generate Gambar Bahan & Deteksi Foto Resep', () => {
    it('extractIngredientsFromPrompt harus mengekstrak bahan valid dari prompt deskriptif dan menolak benda non-pangan', () => {
      const extracted = extractIngredientsFromPrompt(
        'foto telur ayam dan tahu putih, bawang putih di meja dapur'
      );
      expect(extracted).toEqual(['Telur Ayam', 'Tahu Putih', 'Bawang Putih']);

      expect(() => extractIngredientsFromPrompt('foto mio karbu dan gerinda')).toThrow(
        CulinaryGuardrailError
      );
      expect(() => extractIngredientsFromPrompt('semen dan paku')).toThrow(
        CulinaryGuardrailError
      );
      expect(() => extractIngredientsFromPrompt('   ')).toThrow(
        /minimal satu nama bahan makanan/i
      );
    });

    it('generateIngredientImageWithAI harus membuat data gambar SVG bahan masakan yang valid dan menolak bahan non-pangan', async () => {
      const generated = await generateIngredientImageWithAI('Tempe, Cabai Merah, Bawang Putih');

      expect(generated.id).toMatch(/^img-ing-/);
      expect(generated.imageUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
      expect(generated.targetIngredients).toEqual(['Tempe', 'Cabai Merah', 'Bawang Putih']);
      expect(generated.engineName).toBe('BEMAS AI Visual Synthesizer');

      await expect(generateIngredientImageWithAI('mio karbu')).rejects.toThrow(
        CulinaryGuardrailError
      );
    });

    it('detectIngredientsFromImage & detectAndGenerateRecipesFromImage (Offline Vision Fallback) harus mendeteksi bahan foto dan meracik resep yang sesuai', async () => {
      const generated = await generateIngredientImageWithAI(['Tempe', 'Kecap Manis', 'Cabai Rawit']);
      const result = await detectAndGenerateRecipesFromImage(generated);

      expect(result.detection.imageId).toBe(generated.id);
      expect(result.detection.detectedIngredients).toEqual(['Tempe', 'Kecap Manis', 'Cabai Rawit']);
      expect(result.detection.confidence).toBeGreaterThanOrEqual(90);
      expect(result.detection.engineName).toBe('BEMAS AI Vision Analyzer');
      expect(result.detection.freshnessScore).toBeGreaterThanOrEqual(80);
      expect(result.detection.freshnessLabel).toBeTruthy();
      expect(result.detection.shelfLifeEstimate).toMatch(/hari/i);
      expect(result.detection.storageTips).toBeTruthy();
      expect(result.detection.dishIdeas?.length).toBeGreaterThan(0);
      expect(result.detection.perIngredientAnalysis).toHaveLength(3);

      expect(result.recipes.length).toBeGreaterThan(0);
      expect(result.recipes[0].title).toContain('Orek Tempe');
      expect(result.recipes[0].matchedIngredients).toEqual(['Tempe', 'Kecap Manis', 'Cabai Rawit']);
    });

    it('detectAndGenerateRecipesFromImage (Online Gemini Vision Mock) harus membaca deteksi Gemini Vision & mendukung guardrail penolakan', async () => {
      storage.setGeminiApiKey('AIzaSyDummyKeyForVisionTest');
      const generated = await generateIngredientImageWithAI(['Daging Ayam', 'Wortel Segar']);

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        detectedIngredients: ['Daging Ayam', 'Wortel Segar'],
                        confidence: 99,
                        visualSummary: 'Terlihat potongan daging ayam segar dan wortel di atas talenan.',
                        culinaryNotes: 'Sangat cocok untuk olahan sup atau tumisan gurih.'
                      })
                    }
                  ]
                }
              }
            ]
          })
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        {
                          title: 'Sup Ayam Wortel Vision AI',
                          description: 'Sup hangat dari hasil deteksi foto bahan.',
                          matchedIngredients: ['Daging Ayam', 'Wortel Segar'],
                          additionalIngredients: ['Bawang Putih', 'Daun Bawang'],
                          prepTime: '20 Menit',
                          difficulty: 'Mudah',
                          servings: 2,
                          steps: ['Rebus ayam', 'Masukkan wortel dan bumbu']
                        }
                      ])
                    }
                  ]
                }
              }
            ]
          })
        } as Response);

      const res = await detectAndGenerateRecipesFromImage(generated);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(res.detection.engineName).toBe('Google Gemini Vision AI');
      expect(res.detection.confidence).toBe(99);
      expect(res.detection.detectedIngredients).toEqual(['Daging Ayam', 'Wortel Segar']);
      expect(res.recipes[0].title).toBe('Sup Ayam Wortel Vision AI');

      // Uji penolakan guardrail dari Gemini Vision
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      rejected: true,
                      reason: 'Foto yang terdeteksi menampilkan benda logam non-pangan.'
                    })
                  }
                ]
              }
            }
          ]
        })
      } as Response);

      await expect(detectIngredientsFromImage(generated)).rejects.toThrow(
        'Foto yang terdeteksi menampilkan benda logam non-pangan.'
      );
    });

    it('detectAndGenerateRecipesFromImage harus menggabungkan bahan dari banyak foto sekaligus tanpa duplikat dan menolak jika salah satu foto non-pangan', async () => {
      const img1 = await generateIngredientImageWithAI(['Tempe', 'Cabai Rawit']);
      const img2 = await generateIngredientImageWithAI(['Kecap Manis', 'Tempe']);

      const result = await detectAndGenerateRecipesFromImage([img1, img2]);
      expect(result.detection.imageId).toBe(`${img1.id},${img2.id}`);
      expect(result.detection.detectedIngredients).toEqual([
        'Tempe',
        'Cabai Rawit',
        'Kecap Manis'
      ]);
      expect(result.detection.visualSummary).toMatch(/2 foto/i);
      expect(result.recipes.length).toBeGreaterThan(0);
      expect(result.recipes[0].title).toContain('Orek Tempe');

      await expect(
        detectIngredientsFromImage([
          img1,
          {
            id: 'img-nonfood',
            prompt: 'Foto bahan: Mio Karbu',
            imageUrl: 'data:image/png;base64,ZmFrZQ==',
            targetIngredients: ['Mio Karbu'],
            createdAt: new Date().toISOString(),
            engineName: 'Foto Unggahan Pengguna'
          }
        ])
      ).rejects.toThrow(CulinaryGuardrailError);

      // Verifikasi mode online mengirimkan semua inlineData gambar sekaligus ke Gemini Vision
      storage.setGeminiApiKey('AIzaSyDummyMultiPhotoKey');
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      detectedIngredients: ['Bayam', 'Wortel'],
                      confidence: 96,
                      visualSummary: 'Kombinasi bayam dan wortel dari 2 foto.',
                      culinaryNotes: 'Cocok untuk sup bening.'
                    })
                  }
                ]
              }
            }
          ]
        })
      } as Response);

      const multiRasterRes = await detectIngredientsFromImage([
        {
          id: 'p1',
          prompt: 'Foto bahan: Bayam',
          imageUrl: 'data:image/png;base64,AAAA',
          targetIngredients: ['Bayam'],
          createdAt: new Date().toISOString(),
          engineName: 'Foto Unggahan Pengguna'
        },
        {
          id: 'p2',
          prompt: 'Foto bahan: Wortel',
          imageUrl: 'data:image/jpeg;base64,BBBB',
          targetIngredients: ['Wortel'],
          createdAt: new Date().toISOString(),
          engineName: 'Foto Unggahan Pengguna'
        }
      ]);

      expect(multiRasterRes.detectedIngredients).toEqual(['Bayam', 'Wortel']);
      const payload = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));

      // Uji klasifikasi kesegaran Telur Ayam (tidak boleh salah diklasifikasikan sbg daging ayam/sayur)
      const eggAnalysis = analyzeIngredientsFreshnessAndShelfLife(['Telur Ayam', 'telur ayam']);
      expect(eggAnalysis.perIngredientAnalysis).toHaveLength(1);
      expect(eggAnalysis.shelfLifeEstimate).toMatch(/14-21 hari/i);
      expect(eggAnalysis.storageTips.toLowerCase()).toContain('telur');
      expect(eggAnalysis.storageTips.toLowerCase()).not.toContain('laci sayur');

      // Uji ketika Gemini Vision mengembalikan detectedIngredients: [] pada foto unggahan
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ detectedIngredients: [] }) }]
              }
            }
          ]
        })
      } as Response);
      await expect(
        detectIngredientsFromImage({
          id: 'empty-det',
          prompt: 'Foto unggahan: IMG_1234.jpg',
          imageUrl: 'data:image/png;base64,AAAA',
          targetIngredients: [],
          createdAt: new Date().toISOString(),
          engineName: 'Foto Unggahan Pengguna'
        })
      ).rejects.toThrow(/Layanan Gemini Vision gagal memeriksa isi foto/i);
      const inlineParts = payload.contents[0].parts.filter(
        (p: Record<string, unknown>) => Boolean(p.inlineData)
      );
      expect(inlineParts).toHaveLength(2);
    });
  });

  describe('Paket 1 Regresi: Guardrail Lokal, Substring Matching, Kamera WA & Fetch Keamanan', () => {
    it('mengizinkan bahan makanan Indonesia yang mengandung kata non-pangan namun tetap menolak benda non-pangan', () => {
      const allowedFoods = [
        'gula pasir',
        'gula batu',
        'es batu',
        'jambu batu',
        'kayu manis',
        'ubi kayu',
        'sayur paku',
        'roti kasur',
        'roti bantal',
        'mie kaca',
        'pempek kapal selam',
        'garam meja'
      ];

      for (const food of allowedFoods) {
        expect(isNonEdibleItem(food)).toBe(false);
        const added = addIngredientsToList([], food);
        expect(added.error).toBeUndefined();
        expect(added.added).toHaveLength(1);
      }

      expect(isNonEdibleItem('gula pasir dan semen')).toBe(true);
      expect(isNonEdibleItem('batu')).toBe(true);
    });

    it('menolak bypass guardrail berbasis tanda baca, tag HTML, dan karakter zero-width tanpa crash pada null', async () => {
      expect(isNonEdibleItem('bensin!')).toBe(true);
      expect(isNonEdibleItem('Bagaimana cara memasak motor?')).toBe(true);
      expect(isNonEdibleItem('oli-mesin')).toBe(true);
      expect(isNonEdibleItem('hp/laptop')).toBe(true);
      expect(isNonEdibleItem('<b>motor</b>')).toBe(true);
      expect(isNonEdibleItem('mo\u200Btor')).toBe(true);

      await expect(generateRecipesWithAI(['<b>motor</b>'])).rejects.toThrow(CulinaryGuardrailError);
      await expect(generateRecipesWithAI(['mo\u200Btor'])).rejects.toThrow(CulinaryGuardrailError);
      await expect(
        generateRecipesWithAI([null as unknown as string, 'Telur'])
      ).resolves.toBeInstanceOf(Array);
    });

    it('tidak salah mencocokkan substring Bayam/Kaldu Ayam/Tepung Terigu/Keju Leleh/Kubis/Selada', async () => {
      const bayamRecipes = await generateRecipesWithAI(['Bayam']);
      expect(bayamRecipes[0].title).toContain('Bayam');
      expect(bayamRecipes[0].title).not.toMatch(/\bayam\b/i);

      const bayamDetailed = ensureRecipeDetails({
        ...CURATED_RECIPES[0],
        detailedIngredients: undefined,
        matchedIngredients: ['Bayam', 'Kaldu Ayam', 'Tepung Terigu', 'Selada', 'Kubis'],
        additionalIngredients: []
      });
      const getAmt = (name: string) =>
        bayamDetailed.detailedIngredients?.find(i => i.name === name)?.amount;

      expect(getAmt('Bayam')).toBe('1 ikat segar (petik daun)');
      expect(getAmt('Kaldu Ayam')).toBe('1 sendok teh');
      expect(getAmt('Tepung Terigu')).not.toBe('200 g (siangi bersih)');
      expect(getAmt('Selada')).not.toBe('1/2 sendok teh / secukupnya');

      const svgBayam = decodeURIComponent(buildIngredientSceneSvgDataUrl(['Bayam', 'Kubis']));
      expect(svgBayam).toContain('🥬');
      expect(svgBayam).not.toContain('🍗');
      expect(svgBayam).not.toContain('🥔');

      const teriguRecipes = await generateRecipesWithAI(['Tepung Terigu']);
      expect(teriguRecipes[0].title.toLowerCase()).not.toContain('ikan');

      const kejuRecipes = await generateRecipesWithAI(['Keju Leleh']);
      expect(kejuRecipes[0].title.toLowerCase()).not.toContain('ikan');
    });

    it('isGenericCameraFileName mengenali pola nama foto kamera & WhatsApp secara akurat', () => {
      expect(isGenericCameraFileName('IMG-20261120-WA0001.jpg')).toBe(true);
      expect(isGenericCameraFileName('WhatsApp Image 2026-11-20 at 14.15.00.jpeg')).toBe(true);
      expect(isGenericCameraFileName('IMG_20261116.jpg')).toBe(true);
      expect(isGenericCameraFileName('PXL_20261120_141500.MP.jpg')).toBe(true);
      expect(isGenericCameraFileName('bayam_segar.png')).toBe(false);
      expect(isGenericCameraFileName('desain_masjid.png')).toBe(false);
    });

    it('tidak menyertakan ?key= pada URL Gemini dan membatalkan fetch yang melewati batas waktu', async () => {
      storage.setGeminiApiKey('AIzaSyHeaderOnlyKey');
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      {
                        title: 'Telur Dadar Cepat',
                        description: 'Telur dadar praktis.',
                        matchedIngredients: ['Telur'],
                        additionalIngredients: ['Garam'],
                        prepTime: '10 Menit',
                        difficulty: 'Mudah',
                        servings: 1,
                        steps: ['Kocok telur dan goreng']
                      }
                    ])
                  }
                ]
              }
            }
          ]
        })
      } as Response);

      await generateRecipesWithAI(['Telur', 'Garam']);
      const calledUrl = String(fetchSpy.mock.calls[0]?.[0] || '');
      const calledInit = fetchSpy.mock.calls[0]?.[1] as RequestInit;
      expect(calledUrl).not.toContain('?key=');
      expect((calledInit.headers as Record<string, string>)['x-goog-api-key']).toBe(
        'AIzaSyHeaderOnlyKey'
      );

      vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted', 'AbortError'));
            });
          })
      );

      await expect(
        fetchWithTimeout('https://example.com', {}, 15)
      ).rejects.toThrow(/aborted/i);
    });

    it('Fase 3 Regresi: AI quota 429 tidak retry 5x, auth server key dicek, validate key tanpa Authorization, & estimasi harga Telur Ayam / Kaldu Ayam akurat', async () => {
      // 1. validateGeminiApiKey tidak mengirim Authorization agar tidak memotong kuota harian user
      localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, 'jwt-user-token-test');
      const validateSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'AKTIF' }] } }] })
      } as Response);
      const validRes = await validateGeminiApiKey('AIzaSyPersonalKey123');
      expect(validRes.valid).toBe(true);
      const validateHeaders = validateSpy.mock.calls[0]?.[1]?.headers as Record<string, string>;
      expect(validateHeaders['x-goog-api-key']).toBe('AIzaSyPersonalKey123');
      expect(validateHeaders['Authorization']).toBeUndefined();

      // 2. Toggle Mode Lokal mempertahankan kunci API pribadi
      storage.setGeminiApiKey('AIzaSySavedPersonalKey');
      setGeminiLocalMode(true);
      expect(getUserGeminiApiKey()).toBe('AIzaSySavedPersonalKey');
      setGeminiLocalMode(false);

      // 3. AI_QUOTA_EXCEEDED (429) berhenti pada 1 request dan mencatat notice fallback
      vi.restoreAllMocks();
      const quotaSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({
            success: false,
            code: 'AI_QUOTA_EXCEEDED',
            error: 'Kuota harian Resep AI tercapai.'
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        )
      );
      const quotaFallback = await generateRecipesWithAI(['Kentang']);
      expect(quotaSpy).toHaveBeenCalledTimes(1);
      expect(quotaFallback[0].engineName).toBe('BEMAS Generative Culinary Engine');
      expect(getLastAiFallbackNotice()?.reason).toBe('quota_exceeded');

      // 4. Server key aktif tanpa login tidak menembak endpoint /ai/generate dan menandai auth_required
      vi.restoreAllMocks();
      localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
      localStorage.removeItem(STORAGE_KEYS.GEMINI_API_KEY);
      localStorage.removeItem(STORAGE_KEYS.RECIPE_CACHE);
      setServerGeminiConfigured(true);
      const noCallSpy = vi.spyOn(globalThis, 'fetch');
      const guestFallback = await generateRecipesWithAI(['Tempe']);
      expect(noCallSpy).not.toHaveBeenCalled();
      expect(guestFallback[0].engineName).toBe('BEMAS Generative Culinary Engine');
      expect(getLastAiFallbackNotice()?.reason).toBe('auth_required');
      setServerGeminiConfigured(false);

      // 5. Harga bahan Decision Engine akurat (Telur Ayam = 6000, Air Kaldu Ayam / Saus Ikan = 2000) & savingsIdr = 0 saat override food-waste lebih mahal
      expect(estimateIngredientPriceIdr('Telur Ayam', 1)).toBe(6000);
      expect(estimateIngredientPriceIdr('Air Kaldu Ayam / Air Bersih', 1)).toBe(2000);
      expect(estimateIngredientPriceIdr('Saus Ikan', 1)).toBe(2000);
      expect(estimateIngredientPriceIdr('Terasi Udang', 1)).toBe(2000);

      const urgentEval = evaluateBuyVsCook({
        recipe: CURATED_RECIPES[0],
        detailedIngredients: [
          { name: 'Daging Sapi', amount: '500g', isMain: true, scaledAmount: '500g', isChecked: false, inPantry: false },
          { name: 'Udang', amount: '250g', isMain: true, scaledAmount: '250g', isChecked: false, inPantry: false }
        ],
        portionCount: 1,
        baseServings: 1,
        shelfLifeEstimate: '1-2 hari di kulkas',
        places: INITIAL_PLACES,
        userCoords: { lat: -1.1519, lng: 116.8617 }
      });
      expect(urgentEval.verdict).toBe('MASAK');
      expect(urgentEval.estimatedCookCostIdr).toBeGreaterThan(urgentEval.estimatedBuyCostIdr);
      expect(urgentEval.savingsIdr).toBe(0);
    });

    it('Regresi Ikan Kakap & Buncis: bahan, tambahan, dan langkah memasak sinkron 100% tanpa sisipan takaran ganda', async () => {
      localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
      localStorage.removeItem(STORAGE_KEYS.GEMINI_API_KEY);
      localStorage.removeItem(STORAGE_KEYS.RECIPE_CACHE);

      const recipes = await generateRecipesWithAI(['Ikan Kakap', 'Buncis']);
      expect(recipes.length).toBeGreaterThanOrEqual(2);

      const unrequestedExtras = /jeruk nipis|jeruk limau|mentega|kecap|saus tiram|bawang|cabai|nasi|bahan utama/i;
      recipes.forEach(recipe => {
        const stepsText = recipe.steps.join(' ').toLowerCase();
        expect(recipe.additionalIngredients.join(' ')).not.toMatch(unrequestedExtras);
        expect(stepsText).not.toMatch(unrequestedExtras);
        expect(stepsText).not.toContain('sesuai takaran, aduk rata dan masak hingga matang sempurna');
        expect(stepsText).toContain('ikan kakap');
        expect(stepsText).toContain('buncis');
      });
    });

    it('Regresi Live AI Retry: otomatis mencoba model cadangan saat AbortError atau HTTP 504 serta menerima frasa pelengkap nasi di judul', async () => {
      localStorage.removeItem(STORAGE_KEYS.RECIPE_CACHE);
      storage.setGeminiApiKey('AIzaSyRetryTestKey');

      let generateAttempts = 0;
      const retryFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/api/v1/ai/models')) {
          return new Response(
            JSON.stringify({ models: ['gemini-flash-lite-latest', 'gemini-2.5-flash'], version: 'v1beta' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        generateAttempts += 1;
        if (generateAttempts === 1) {
          throw new DOMException('The operation was aborted', 'AbortError');
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        {
                          title: 'Tumis Ikan Kakap & Buncis Pendamping Nasi',
                          description: 'Olahan ikan kakap dan buncis gurih sederhana.',
                          matchedIngredients: ['Ikan Kakap', 'Buncis'],
                          additionalIngredients: ['Minyak Goreng', 'Garam', 'Merica'],
                          prepTime: '15 Menit',
                          difficulty: 'Mudah',
                          servings: 2,
                          steps: [
                            'Potong ikan kakap dan buncis sesuai ukuran saji.',
                            'Panaskan minyak goreng, masak ikan kakap lalu masukkan buncis bersama garam dan merica hingga matang.'
                          ],
                          tips: 'Masak buncis sebentar agar tetap renyah.'
                        }
                      ])
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const retriedAfterAbort = await generateRecipesWithAI(['Ikan Kakap', 'Buncis']);
      expect(generateAttempts).toBe(2);
      expect(retriedAfterAbort[0].engineName).toBe('Google Gemini Flash');
      expect(retriedAfterAbort[0].title).toContain('Pendamping Nasi');

      retryFetchSpy.mockRestore();
      localStorage.removeItem(STORAGE_KEYS.RECIPE_CACHE);

      let gatewayAttempts = 0;
      const gatewaySpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/api/v1/ai/models')) {
          return new Response(
            JSON.stringify({ models: ['gemini-flash-lite-latest', 'gemini-2.5-flash'], version: 'v1beta' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        gatewayAttempts += 1;
        if (gatewayAttempts === 1) {
          return new Response(
            JSON.stringify({ success: false, error: 'Upstream Gemini timeout' }),
            { status: 504, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify([
                        {
                          title: 'Sup Ikan Kakap Buncis Bening',
                          description: 'Sup hangat ikan kakap dan buncis segar.',
                          matchedIngredients: ['Ikan Kakap', 'Buncis'],
                          additionalIngredients: ['Air Matang', 'Garam', 'Merica'],
                          prepTime: '15 Menit',
                          difficulty: 'Mudah',
                          servings: 2,
                          steps: ['Rebus air matang, masukkan ikan kakap dan buncis bersama garam serta merica.']
                        }
                      ])
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });

      const retriedAfter504 = await generateRecipesWithAI(['Ikan Kakap', 'Buncis']);
      expect(gatewayAttempts).toBe(2);
      expect(retriedAfter504[0].engineName).toBe('Google Gemini Flash');
      expect(retriedAfter504[0].title).toBe('Sup Ikan Kakap Buncis Bening');
      gatewaySpy.mockRestore();
      localStorage.removeItem(STORAGE_KEYS.GEMINI_API_KEY);
      localStorage.removeItem(STORAGE_KEYS.RECIPE_CACHE);
    });
  });
});
