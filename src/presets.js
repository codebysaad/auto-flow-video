import { sanitizePromptLevel1 } from './promptSanitizer.js';

const STYLE_ANCHOR =
  '3D animated family feature-film style, soft warm storybook textures, expressive large eyes, natural Indonesian family aesthetic, cinematic shallow depth of field, clean dialogue and natural foley only, no background music.';

const BIMA_DESC =
  'Bima (cheerful young Indonesian animated boy character, slightly messy short black hair, warm brown skin, bright yellow t-shirt with a small blue star print, denim shorts, white sneakers)';
const BIMA_PAJAMA =
  'Bima (cheerful young Indonesian animated boy character, slightly messy short black hair, warm brown skin, wearing cozy blue star-patterned home shirt and trousers)';
const IBU_DESC =
  'Ibu (gentle Indonesian animated mother character, warm olive skin, kind expressive eyes, neat dark hair in a low bun, modest sage-green long-sleeve blouse, cream kitchen apron, dark trousers)';
const AYAH_DESC =
  'Ayah (kind Indonesian animated father character, warm tan skin, short neat black hair, gentle smile, light blue collared shirt with rolled-up sleeves, khaki pants)';
const MILO_DESC =
  'Milo (chubby cute orange tabby cat with big green eyes and a small red collar)';

const RAW_PROJECT = {
  id: 'pahlawan-super-di-rumah-bima',
  name: 'Pahlawan Super di Rumah Bima',
  description:
    'Film anak usia <10 tahun tentang pentingnya berbakti kepada kedua orang tua (durasi ±5 menit, 24 shot ≤15 dtk). Dirancang 1 output per scene dengan prompt super mendetail & aman filter.',
  styleAnchor: STYLE_ANCHOR,
  scenes: [
    {
      id: 'shot-01',
      title: 'Kapten Bima Beraksi',
      act: 'Babak 1',
      durationSec: 12,
      transitionFromPrev: 'cut',
      camera: 'Wide Shot -> Slow Push-In',
      ingredients: ['Bima', 'Milo', 'LOC_RUANG_TAMU'],
      dialogue:
        'Bima: "Haaah! Kapten Bima siap menyelamatkan dunia! Pahlawan super itu harus kuat dan punya kekuatan besar!"',
      prompt: `Setting & Time: Cozy Indonesian family living room in warm golden late-afternoon sunlight streaming through sheer cream curtains; beige sofa, wooden coffee table, colorful toy blocks and robot toys scattered across the rug. Characters: ${BIMA_DESC} wearing a red bath towel tied around his neck like a superhero cape; ${MILO_DESC} sitting nearby tilting its head curiously. Action & Expression: Bima stands proudly on the rug, hands on hips then punches the air heroically with wide excited eyes and an energetic grin. Camera: Smooth wide establishing shot slowly pushing in toward Bima at kid eye-level. Voice & Audio: Energetic, playful, crystal-clear 7-year-old Indonesian boy voice speaking enthusiastically: "Haaah! Kapten Bima siap menyelamatkan dunia! Pahlawan super itu harus kuat dan punya kekuatan besar!" Soft fabric swoosh of towel cape and light meow from Milo. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-02',
      title: 'Ibu Memanggil dari Dapur',
      act: 'Babak 1',
      durationSec: 14,
      transitionFromPrev: 'cut',
      camera: 'Medium Shot -> Gentle Pan',
      ingredients: ['Ibu', 'LOC_DAPUR'],
      dialogue:
        'Ibu: "Bima sayang, makan malamnya sudah hampir siap. Tolong rapikan mainannya dulu ya, Nak, lalu bantu Ibu ambilkan sendok."',
      prompt: `Setting & Time: Warm cozy Indonesian home kitchen and small wooden dining table in late-afternoon indoor golden light, soft warm pendant lamp glowing overhead, steaming bowl of vegetable soup on the table. Characters: ${IBU_DESC}. Action & Expression: Ibu carefully sets down a warm soup bowl, lightly wipes a bit of tiredness from her forehead, then turns toward the living room doorway with a loving patient smile and gentle encouraging eyes. Camera: Steady medium shot gently panning with Ibu as she looks toward the doorway. Voice & Audio: Soft, warm, nurturing 34-year-old Indonesian mother voice calling tenderly: "Bima sayang, makan malamnya sudah hampir siap. Tolong rapikan mainannya dulu ya, Nak, lalu bantu Ibu ambilkan sendok." Subtle clink of ceramic bowl and warm kitchen ambience. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-03',
      title: 'Bima Menjawab Malas',
      act: 'Babak 1',
      durationSec: 12,
      transitionFromPrev: 'cut',
      camera: 'Medium Close-Up',
      ingredients: ['Bima', 'LOC_RUANG_TAMU'],
      dialogue:
        'Bima: "Aduh, sebentar dong, Bu! Bima lagi sibuk main nih! Nanti aja ya beres-beresnya!"',
      prompt: `Setting & Time: Cozy Indonesian living room in late-afternoon warm sunlight, scattered colorful toy blocks blurred in foreground. Characters: ${BIMA_DESC} wearing his red towel superhero cape, gripping a small plastic toy robot. Action & Expression: Bima furrows his brows, puffs his cheeks slightly in an impatient childish frown, keeping his eyes on the toy robot instead of turning toward the kitchen, shrugging dismissively. Camera: Eye-level medium close-up capturing clear facial expression and lip-sync. Voice & Audio: Impatient, slightly grumpy 7-year-old Indonesian boy voice answering loudly: "Aduh, sebentar dong, Bu! Bima lagi sibuk main nih! Nanti aja ya beres-beresnya!" Soft plastic toy clicking sound. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-04',
      title: 'Ayah Pulang Kerja Lelah',
      act: 'Babak 1',
      durationSec: 14,
      transitionFromPrev: 'cut',
      camera: 'Medium Wide Shot',
      ingredients: ['Ayah', 'Bima', 'LOC_RUANG_TAMU'],
      dialogue:
        'Ayah: "Halo jagoan Ayah..." | Bima: "Yah! Ayah beli robot baru yang Bima minta kemarin nggak?"',
      prompt: `Setting & Time: Entrance of cozy Indonesian living room in early evening dusk light, warm indoor lamps just turned on, faint evening drizzle visible outside the doorway. Characters: ${AYAH_DESC} carrying a worn brown leather work bag, hair slightly damp, shoulders visibly tired; ${BIMA_DESC} with red towel cape. Action & Expression: The front door opens; Ayah steps inside looking weary yet immediately brightens with a gentle affectionate smile toward his son. Before Ayah can even put his bag down, Bima rushes up eagerly, tugging Ayah's shirt sleeve with impatient excited eyes. Camera: Medium wide shot framing the doorway and living room entrance with subtle handheld warmth. Voice & Audio: Warm, slightly tired, gentle 36-year-old Indonesian father voice: "Halo jagoan Ayah..." Immediately interrupted by eager fast 7-year-old boy voice: "Yah! Ayah beli robot baru yang Bima minta kemarin nggak?" Soft door creak and footsteps. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-05',
      title: 'Senyum Letih Ayah dan Ibu',
      act: 'Babak 1',
      durationSec: 13,
      transitionFromPrev: 'last-frame',
      camera: 'Medium Two-Shot',
      ingredients: ['Ayah', 'Ibu', 'Bima', 'LOC_RUANG_TAMU'],
      dialogue:
        'Ayah: "Maaf ya Nak, hari ini Ayah belum sempat. Nanti kalau ada rezeki ya."',
      prompt: `Setting & Time: Continuing seamlessly in the warm-lit Indonesian living room entrance in early evening. Characters: ${AYAH_DESC}, ${BIMA_DESC}, and ${IBU_DESC} walking in from the kitchen holding a glass of water. Action & Expression: Ayah bends down gently and pats Bima's head with calm patience and loving eyes. Bima lowers his eyes in mild disappointment, sighs, and walks back toward his toys. Ibu stands beside Ayah handing him water; Ayah and Ibu share a quiet, tired yet deeply loving glance without anger. Camera: Smooth medium shot shifting gently to focus on Ayah and Ibu's tender unspoken expression. Voice & Audio: Calm, patient, reassuring 36-year-old Indonesian father voice: "Maaf ya Nak, hari ini Ayah belum sempat. Nanti kalau ada rezeki ya." Soft sigh and gentle footsteps. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-06',
      title: 'Malam Hujan Bima Terbangun',
      act: 'Babak 2',
      durationSec: 12,
      transitionFromPrev: 'cut',
      camera: 'Medium Shot -> Slow Follow',
      ingredients: ['Bima', 'LOC_KAMAR_BIMA'],
      dialogue:
        'Bima: "Hmm... Bima haus. Kok di luar masih ada lampu nyala ya?"',
      prompt: `Setting & Time: Quiet children's bedroom at rainy night; soft blue moonlight and raindrops trickling down the window pane, warm yellow bedside nightlamp glowing softly, wooden bed with blue star blanket and small bookshelf. Characters: ${BIMA_PAJAMA}. Action & Expression: Bima sits up sleepily in bed, rubs his big eyes with small fists, climbs gently off the mattress, and tiptoes over to peek curiously through a narrow crack of his bedroom door where warm light spills in from the living room. Camera: Soft medium shot gently tracking Bima from bed to bedroom door. Voice & Audio: Sleepy, soft whispering 7-year-old Indonesian boy voice: "Hmm... Bima haus. Kok di luar masih ada lampu nyala ya?" Gentle steady rain tapping window and distant soft thunder. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-07',
      title: 'Ayah Memperbaiki Robot Tengah Malam',
      act: 'Babak 2',
      durationSec: 14,
      transitionFromPrev: 'cut',
      camera: 'Medium Shot (Slow Track)',
      ingredients: ['Ayah', 'LOC_RUANG_TAMU'],
      dialogue:
        'Ayah: "Nah... kakinya sudah kuat lagi. Pasti besok Bima senang..."',
      prompt: `Setting & Time: Dimly lit Indonesian living room late at night during rain, illuminated solely by one warm glowing desk lamp on the wooden coffee table; wet brown work shoes rest neatly near the front door in soft background shadow. Characters: ${AYAH_DESC} still wearing his rolled-up light blue shirt, eyelids heavy with sleepiness. Action & Expression: Ayah sits cross-legged at the low table carefully gluing and tightening the broken leg of Bima's toy robot with patient hands. He stifles a gentle tired yawn, tests the fixed leg, and smiles warmly with deep fatherly love. Camera: Slow tender tracking medium shot moving closer to Ayah's hands and tired loving face. Voice & Audio: Quiet, drowsy, affectionate Indonesian father voice murmuring softly to himself: "Nah... kakinya sudah kuat lagi. Pasti besok Bima senang..." Soft steady rain outside. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-08',
      title: 'Ibu Menyiapkan Seragam dan Bekal',
      act: 'Babak 2',
      durationSec: 13,
      transitionFromPrev: 'cut',
      camera: 'Medium Shot',
      ingredients: ['Ibu', 'LOC_DAPUR'],
      dialogue:
        'Ibu: "Alhamdulillah, baju sekolah Bima sudah rapi. Semoga besok anak Ibu semangat belajar."',
      prompt: `Setting & Time: Warm dimly lit Indonesian kitchen and dining corner late at rainy night under a single soft pendant light. Characters: ${IBU_DESC} without her apron, looking visibly tired after a long day. Action & Expression: Ibu neatly folds Bima's white-and-red elementary school uniform and places a colorful kids lunchbox neatly beside it. She pauses briefly, places one hand on her sore shoulder to massage it gently with a quiet exhale, then looks at the uniform with a glowing peaceful smile. Camera: Intimate eye-level medium shot slowly pushing in slightly on her caring expression. Voice & Audio: Soft, tender, slightly tired Indonesian mother voice whispering warmly: "Alhamdulillah, baju sekolah Bima sudah rapi. Semoga besok anak Ibu semangat belajar." Gentle fabric rustle and soft rain outside. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-09',
      title: 'Mata Hati Bima Terbuka',
      act: 'Babak 2',
      durationSec: 13,
      transitionFromPrev: 'cut',
      camera: 'Close-Up',
      ingredients: ['Bima', 'Milo', 'LOC_KAMAR_BIMA'],
      dialogue:
        'Bima: "Ternyata... Ayah dan Ibu capek sekali ya... tapi tetap mikirin Bima..."',
      prompt: `Setting & Time: Softly shadowed bedroom doorway at night with warm golden rim-light spilling across Bima's face from the living room. Characters: ${BIMA_PAJAMA}; ${MILO_DESC} quietly rubbing its furry cheek against Bima's ankle. Action & Expression: Bima's big expressive eyes widen and glisten softly with heartfelt realization and gentle childlike regret. He slowly looks down at his small hands, remembering how grumpy he was earlier, hugging the doorframe softly. Camera: Emotional close-up centered on Bima's expressive face with shallow depth of field. Voice & Audio: Quiet, touched, slightly remorseful 7-year-old Indonesian boy whisper: "Ternyata... Ayah dan Ibu capek sekali ya... tapi tetap mikirin Bima..." Soft rain ambience and gentle cat purr. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-10',
      title: 'Pertanyaan Polos di Teras Pagi',
      act: 'Babak 2',
      durationSec: 12,
      transitionFromPrev: 'cut',
      camera: 'Wide Shot -> Medium Shot',
      ingredients: ['Bima', 'Ibu', 'Ayah', 'LOC_TERAS'],
      dialogue:
        'Bima: "Yah, Bu... Bima mau tanya. Kenapa Ayah sama Ibu nggak pernah capek ngurusin Bima? Padahal kemarin Bima kan sempat bandel..."',
      prompt: `Setting & Time: Bright cheerful Indonesian house front porch on a crisp sunny Sunday morning, sparkling golden sunbeams through green leaves, wooden chairs, small table with two warm teacups, potted healthy green mango sapling nearby. Characters: ${AYAH_DESC}, ${IBU_DESC}, and ${BIMA_DESC} holding his repaired toy robot tenderly against his chest. Action & Expression: Bima walks calmly onto the porch, sits closely between Ayah and Ibu, looks up at both of them with innocent curious eyes and a sincere expression. Camera: Wide sunny establishing shot gliding smoothly into a warm medium family shot. Voice & Audio: Sincere, curious, gentle 7-year-old Indonesian boy voice: "Yah, Bu... Bima mau tanya. Kenapa Ayah sama Ibu nggak pernah capek ngurusin Bima? Padahal kemarin Bima kan sempat bandel..." Soft cheerful morning birdsong. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-11',
      title: 'Analogi Tanaman Kecil dan Matahari',
      act: 'Babak 2',
      durationSec: 15,
      transitionFromPrev: 'cut',
      camera: 'Medium Close-Up -> Soft Pan to Plant',
      ingredients: ['Ibu', 'Bima', 'LOC_TERAS'],
      dialogue:
        'Ibu: "Bima, lihat tanaman kecil di pot itu. Waktu masih kecil, dia butuh disiram dan disinari matahari setiap hari supaya tumbuh kuat. Ayah dan Ibu menjaga Bima bukan karena terpaksa, tapi karena kami sayang sekali sama Bima."',
      prompt: `Setting & Time: Sunlit Indonesian front porch in radiant golden morning light, lush potted young mango sapling glistening with morning dew in foreground right. Characters: ${IBU_DESC} and ${BIMA_DESC}. Action & Expression: Ibu smiles warmly and gestures gently toward the thriving small green sapling in the terracotta pot; Bima leans forward with fascinated big eyes, following her finger and nodding thoughtfully as she speaks like telling a warm story. Camera: Medium close-up smoothly panning slightly to include the glowing green sapling and both warm faces. Voice & Audio: Gentle, warm, storytelling 34-year-old Indonesian mother voice speaking clearly and lovingly: "Bima, lihat tanaman kecil di pot itu. Waktu masih kecil, dia butuh disiram dan disinari matahari setiap hari supaya tumbuh kuat. Ayah dan Ibu menjaga Bima bukan karena terpaksa, tapi karena kami sayang sekali sama Bima." Soft breeze rustling leaves. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-12',
      title: 'Analogi Baterai Tenaga Ayah',
      act: 'Babak 2',
      durationSec: 14,
      transitionFromPrev: 'cut',
      camera: 'Medium Close-Up',
      ingredients: ['Ayah', 'Bima', 'LOC_TERAS'],
      dialogue:
        'Ayah: "Nah, tahu nggak kenapa berbakti ke orang tua itu penting? Karena tiap Bima bicara lembut, mau bantu, dan sayang sama kami... itu seperti baterai super yang bikin capek Ayah Ibu langsung hilang!"',
      prompt: `Setting & Time: Bright sunny front porch in warm morning golden light, soft blurred garden foliage behind. Characters: ${AYAH_DESC} and ${BIMA_DESC}. Action & Expression: Ayah places a warm encouraging hand on Bima's shoulder, then playfully draws an imaginary glowing battery charging up on his own chest with animated fun gestures and a joyful beaming smile while Bima listens captivated. Camera: Medium close-up angled warmly on Ayah and Bima's attentive face. Voice & Audio: Warm, cheerful, expressive 36-year-old Indonesian father voice speaking clearly to a child: "Nah, tahu nggak kenapa berbakti ke orang tua itu penting? Karena tiap Bima bicara lembut, mau bantu, dan sayang sama kami... itu seperti baterai super yang bikin capek Ayah Ibu langsung hilang!" Soft cheerful birdsong in background. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-13',
      title: 'Bayangan Jubah Pahlawan Ayah dan Ibu',
      act: 'Babak 2',
      durationSec: 14,
      transitionFromPrev: 'cut',
      camera: 'Medium Wide Shot (Whimsical Glow)',
      ingredients: ['Bima', 'Ayah', 'Ibu', 'LOC_TERAS'],
      dialogue:
        'Bima: "Waaah! Berarti... Ayah dan Ibu itu pahlawan super sungguhan dong?! Yang kekuatannya pakai rasa sayang!"',
      prompt: `Setting & Time: Sun-drenched Indonesian front porch in bright magical morning sunbeams. Characters: ${BIMA_DESC} facing ${AYAH_DESC} and ${IBU_DESC}. Action & Expression: Bima's eyes light up with pure childlike wonder and awe; in Bima's playful imagination, soft golden storybook sparkles swirl gently and translucent shimmering golden superhero light-capes briefly appear fluttering behind Ayah and Ibu as they smile, then softly dissolve back into warm morning sunlight. Bima claps his hands delightedly. Camera: Smooth medium wide shot with a subtle joyful push-in. Voice & Audio: Amazed, joyful, bright 7-year-old Indonesian boy voice: "Waaah! Berarti... Ayah dan Ibu itu pahlawan super sungguhan dong?! Yang kekuatannya pakai rasa sayang!" Soft gentle magical chime foley as sparkles appear. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-14',
      title: 'Tekad Asisten Pahlawan Super',
      act: 'Babak 2',
      durationSec: 11,
      transitionFromPrev: 'last-frame',
      camera: 'Medium Shot',
      ingredients: ['Bima', 'Ayah', 'Ibu', 'LOC_TERAS'],
      dialogue:
        'Bima: "Kalau gitu, mulai hari ini, Bima mau jadi asisten pahlawan super! Siap berbakti!"',
      prompt: `Setting & Time: Continuing seamlessly on the sunny morning front porch in warm golden light. Characters: ${BIMA_DESC}, ${AYAH_DESC}, and ${IBU_DESC}. Action & Expression: Ayah and Ibu laugh happily together; Bima hops eagerly off the chair, stands straight with adorable determination, and snaps a playful crisp superhero salute with a huge proud smile. Camera: Medium shot keeping all three framed warmly as Bima pops up with bouncy Pixar-style motion. Voice & Audio: Enthusiastic, cheerful, confident 7-year-old Indonesian boy voice: "Kalau gitu, mulai hari ini, Bima mau jadi asisten pahlawan super! Siap berbakti!" Warm family chuckles. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-15',
      title: 'Aksi 1: Menjawab Lembut dan Sigap',
      act: 'Babak 3',
      durationSec: 12,
      transitionFromPrev: 'cut',
      camera: 'Medium Wide Shot',
      ingredients: ['Bima', 'Ibu', 'LOC_RUANG_TAMU'],
      dialogue:
        'Ibu: "Bima, boleh bantu Ibu sebentar, Nak?" | Bima: "Siap, Bu! Bima datang!"',
      prompt: `Setting & Time: Bright sunlit Indonesian living room during cheerful daytime, clean airy lighting. Characters: ${IBU_DESC} peeking gently from the kitchen doorway; ${BIMA_DESC} sitting on the rug playing calmly with wooden blocks. Action & Expression: Ibu calls out kindly; immediately without hesitation, Bima sets his block down neatly, springs up with a bright happy grin, and jogs briskly toward Ibu with respectful energy. Camera: Crisp medium wide shot showing both the kitchen doorway and Bima's eager reaction. Voice & Audio: Soft gentle Indonesian mother voice: "Bima, boleh bantu Ibu sebentar, Nak?" Followed immediately by cheerful polite 7-year-old boy voice: "Siap, Bu! Bima datang!" Light cheerful footsteps. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-16',
      title: 'Aksi 1: Merapikan Mainan Sendiri',
      act: 'Babak 3',
      durationSec: 14,
      transitionFromPrev: 'cut',
      camera: 'Medium Shot',
      ingredients: ['Bima', 'Ibu', 'Milo', 'LOC_RUANG_TAMU'],
      dialogue:
        'Bima: "Cara pertama: kalau dipanggil, langsung jawab yang lembut dan rapiin mainan sendiri!" | Ibu: "Wah, pintar sekali anak Ibu. Terima kasih ya, Bima!"',
      prompt: `Setting & Time: Bright daytime Indonesian living room, clean tidy rug and colorful wooden toy storage bin. Characters: ${BIMA_DESC}, ${IBU_DESC}, and ${MILO_DESC} playfully batting a soft plush ball beside the bin. Action & Expression: Bima enthusiastically scoops colorful toy blocks and his robot neatly into the storage bin, brushes his hands cleanly, and flashes a proud joyful smile. Ibu claps softly with beaming grateful eyes and touches his shoulder lovingly. Camera: Warm medium shot framing Bima, Ibu, and playful Milo cleanly. Voice & Audio: Cheerful proud 7-year-old boy voice: "Cara pertama: kalau dipanggil, langsung jawab yang lembut dan rapiin mainan sendiri!" Warm proud Indonesian mother voice: "Wah, pintar sekali anak Ibu. Terima kasih ya, Bima!" Gentle wooden block clatter into bin. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-17',
      title: 'Aksi 2: Membawakan Air untuk Ayah',
      act: 'Babak 3',
      durationSec: 12,
      transitionFromPrev: 'cut',
      camera: 'Medium Tracking Shot',
      ingredients: ['Bima', 'Ayah', 'LOC_RUANG_TAMU'],
      dialogue:
        'Bima: "Ayah pasti capek habis kerja. Ini air minum buat Ayah, biar baterainya penuh lagi!"',
      prompt: `Setting & Time: Warm late-afternoon golden sunlight filling the cozy Indonesian living room. Characters: ${AYAH_DESC} sitting back relaxing on the beige sofa after work; ${BIMA_DESC} walking carefully from the kitchen doorway toward the sofa. Action & Expression: Bima holds a clear glass of fresh drinking water steadily with both small hands, walking slowly with adorable concentration so it does not spill, smiling sweetly as he offers it to Ayah. Camera: Smooth medium tracking shot gliding alongside Bima as he reaches Ayah on the sofa. Voice & Audio: Sweet, caring, cheerful 7-year-old Indonesian boy voice: "Ayah pasti capek habis kerja. Ini air minum buat Ayah, biar baterainya penuh lagi!" Soft careful footsteps. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-18',
      title: 'Aksi 2: Tenaga Ayah Penuh 100 Persen',
      act: 'Babak 3',
      durationSec: 14,
      transitionFromPrev: 'last-frame',
      camera: 'Medium Close-Up',
      ingredients: ['Ayah', 'Bima', 'LOC_RUANG_TAMU'],
      dialogue:
        'Ayah: "Wahhh! Langsung penuh seratus persen tenaga Ayah! Terima kasih ya, jagoan hebat!" | Bima: "Hihi, itu cara kedua: bantu hal kecil yang bikin Ayah Ibu senang!"',
      prompt: `Setting & Time: Continuing seamlessly on the beige sofa in warm late-afternoon Indonesian living room. Characters: ${AYAH_DESC} and ${BIMA_DESC}. Action & Expression: Ayah accepts the glass with touched glowing eyes, takes a refreshing sip, sets it safely on the coffee table, and comically flexes both arms like a fully recharged superhero with a huge joyful laugh; Bima giggles delightedly holding up two fingers proudly. Camera: Warm medium close-up capturing both expressive faces and playful chemistry. Voice & Audio: Booming playful grateful Indonesian father voice: "Wahhh! Langsung penuh seratus persen tenaga Ayah! Terima kasih ya, jagoan hebat!" Giggling cheerful 7-year-old boy voice: "Hihi, itu cara kedua: bantu hal kecil yang bikin Ayah Ibu senang!" Light joyful laughter. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-19',
      title: 'Aksi 3: Salim dan Meminta Maaf',
      act: 'Babak 3',
      durationSec: 13,
      transitionFromPrev: 'cut',
      camera: 'Medium Shot',
      ingredients: ['Bima', 'Ibu', 'Ayah', 'LOC_KAMAR_BIMA'],
      dialogue:
        'Bima: "Ayah, Ibu, maaf ya kalau kemarin Bima sempat bandel. Bima sayang banget sama Ayah dan Ibu."',
      prompt: `Setting & Time: Peaceful cozy children's bedroom at night lit by a warm amber bedside lamp, soft starry night sky outside the window. Characters: ${BIMA_PAJAMA} sitting neatly on his bed; ${IBU_DESC} and ${AYAH_DESC} sitting lovingly on either side of him. Action & Expression: Bima gently takes Ibu's hand and kisses the back of it respectfully (Indonesian salim gesture), then kisses Ayah's hand respectfully, looking up at both with sweet sincere eyes and a tender smile. Camera: Intimate steady medium shot bathed in cozy warm bedtime lamplight. Voice & Audio: Soft, heartfelt, gentle 7-year-old Indonesian boy voice: "Ayah, Ibu, maaf ya kalau kemarin Bima sempat bandel. Bima sayang banget sama Ayah dan Ibu." Quiet peaceful night room tone. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-20',
      title: 'Aksi 3: Doa Tulus Sebelum Tidur',
      act: 'Babak 3',
      durationSec: 13,
      transitionFromPrev: 'cut',
      camera: 'Close-Up',
      ingredients: ['Bima', 'LOC_KAMAR_BIMA'],
      dialogue:
        'Bima: "Dan cara ketiga: selalu doakan mereka. Ya Tuhan, sayangilah dan sehatkanlah Ayah dan Ibu selalu, seperti mereka menyayangi Bima."',
      prompt: `Setting & Time: Warm golden bedside lamplight inside the peaceful cozy bedroom at night, soft blurred starry window behind. Characters: ${BIMA_PAJAMA}. Action & Expression: Bima calmly closes his eyes, lifts both small hands together palm-up in a serene sincere child's prayer, face glowing softly with peace and innocent devotion. Camera: Gentle tender close-up with very slow push-in toward Bima's peaceful praying expression. Voice & Audio: Calm, sweet, sincere 7-year-old Indonesian boy voice speaking gently and clearly: "Dan cara ketiga: selalu doakan mereka. Ya Tuhan, sayangilah dan sehatkanlah Ayah dan Ibu selalu, seperti mereka menyayangi Bima." Serene quiet room ambience. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-21',
      title: 'Pelukan Hangat Keluarga',
      act: 'Babak 4',
      durationSec: 12,
      transitionFromPrev: 'last-frame',
      camera: 'Medium Wide Shot -> Slow Pull-Back',
      ingredients: ['Bima', 'Ibu', 'Ayah', 'Milo', 'LOC_KAMAR_BIMA'],
      dialogue:
        'Ibu: "Kami juga sayang sekali sama Bima. Anak baik, kebanggaan Ayah dan Ibu."',
      prompt: `Setting & Time: Continuing seamlessly in the cozy golden-lit bedroom at night. Characters: ${BIMA_PAJAMA}, ${IBU_DESC}, ${AYAH_DESC}, and ${MILO_DESC}. Action & Expression: As Bima lowers his hands and smiles, Ayah and Ibu wrap Bima in a big warm loving group hug from both sides, cheeks pressed gently together with pure radiant happiness—all tiredness gone. Milo hops onto the foot of the blue star blanket and curls up happily. Camera: Heartwarming medium wide shot slowly pulling back to frame the loving family embrace. Voice & Audio: Soft, deeply loving, slightly emotional Indonesian mother voice: "Kami juga sayang sekali sama Bima. Anak baik, kebanggaan Ayah dan Ibu." Soft contented sigh and gentle purr. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-22',
      title: 'Pesan Bima ke Penonton Anak',
      act: 'Babak 4',
      durationSec: 12,
      transitionFromPrev: 'cut',
      camera: 'Medium Close-Up (Direct to Camera)',
      ingredients: ['Bima', 'Ayah', 'Ibu', 'LOC_TERAS'],
      dialogue:
        'Bima: "Teman-teman, pahlawan super itu ternyata ada di rumah kita sendiri! Mereka adalah Ayah dan Ibu kita."',
      prompt: `Setting & Time: Bright sparkling sunny morning on the cozy Indonesian front porch, golden sunbeams and soft blooming flowers. Characters: ${BIMA_DESC} in sharp foreground; ${AYAH_DESC} and ${IBU_DESC} softly blurred in background happily watering the thriving green mango sapling together. Action & Expression: Bima looks directly into the camera lens with a warm friendly grin, waves hello enthusiastically, then points his thumb playfully back toward Ayah and Ibu with sparkling joyful eyes. Camera: Crisp kid-friendly medium close-up at eye level with beautiful creamy background bokeh. Voice & Audio: Bright, friendly, inviting 7-year-old Indonesian boy voice speaking directly to young viewers: "Teman-teman, pahlawan super itu ternyata ada di rumah kita sendiri! Mereka adalah Ayah dan Ibu kita." Cheerful soft morning birdsong. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-23',
      title: 'Ajakan Memeluk Ayah dan Ibu',
      act: 'Babak 4',
      durationSec: 10,
      transitionFromPrev: 'last-frame',
      camera: 'Medium Close-Up',
      ingredients: ['Bima', 'Ayah', 'Ibu', 'LOC_TERAS'],
      dialogue:
        'Bima: "Yuk, habis ini kita peluk Ayah dan Ibu, bilang terima kasih, dan bantu mereka hari ini ya! Dadah!"',
      prompt: `Setting & Time: Continuing seamlessly on the sunny golden morning front porch. Characters: ${BIMA_DESC} in foreground; ${AYAH_DESC} and ${IBU_DESC} smiling warmly in soft background. Action & Expression: Bima spreads both arms wide in a cute playful hugging gesture toward the camera with a big radiant grin, waves cheerfully goodbye with both hands, then turns and runs happily back into Ayah and Ibu's open arms. Camera: Steady warm medium close-up holding focus cleanly as Bima runs toward his parents. Voice & Audio: Joyful, warm, encouraging 7-year-old Indonesian boy voice: "Yuk, habis ini kita peluk Ayah dan Ibu, bilang terima kasih, dan bantu mereka hari ini ya! Dadah!" Happy cheerful giggles. ${STYLE_ANCHOR}`,
    },
    {
      id: 'shot-24',
      title: 'Penutup Hangat Rumah Bima',
      act: 'Babak 4',
      durationSec: 8,
      transitionFromPrev: 'cut',
      camera: 'Wide Crane-Up Shot',
      ingredients: ['Bima', 'Ayah', 'Ibu', 'Milo', 'LOC_TERAS'],
      dialogue: '(Tanpa dialog — tawa hangat keluarga & ruang langit bersih untuk teks TAMAT)',
      prompt: `Setting & Time: Wide sunlit view of the cozy Indonesian home front porch and garden in radiant golden morning light, leaving clean bright pastel blue-and-gold sky open across the upper third of the frame for end title credits. Characters: ${BIMA_DESC}, ${AYAH_DESC}, ${IBU_DESC}, and ${MILO_DESC}. Action & Expression: Bima hugs Ayah and Ibu happily beside the thriving green mango sapling while Milo wags its tail happily on the porch steps; the family laughs warmly together bathed in golden light. Camera: Smooth cinematic wide shot slowly craning upward and pulling gently away into the bright warm morning sky. Voice & Audio: Gentle joyful family laughter fading softly into cheerful morning birdsong, no spoken dialogue. ${STYLE_ANCHOR}`,
    },
  ],
};

export const DEFAULT_PROJECT = {
  ...RAW_PROJECT,
  scenes: RAW_PROJECT.scenes.map((s) => ({
    ...s,
    prompt: sanitizePromptLevel1(s.prompt),
  })),
};
