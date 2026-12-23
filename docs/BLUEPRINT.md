# Hybrid Living World RPG — Blueprint v1.0 (acuan proyek)

> Sumber: https://chatgpt.com/s/t_6b2b63f7a218819189af5e8faca69d5c
> Disimpan: 2026-12-23. File ini acuan desain. Adaptasi implementasi Perchance
> (browser, tanpa server Node/PostgreSQL) ada di SPEC.md dan README.md.
> Ekstraksi: json-double-decode, 53489 karakter dari pesan assistant.

---
Oke. Kita buat **Blueprint Teknis Lengkap — Hybrid Living World RPG v1.0**.

Aku akan menyusunnya bukan sekadar daftar fitur, tetapi sebagai panduan pembangunan sistem dari nol sampai seluruh sistem saling terhubung. Jadi setiap sistem akan memiliki:

1. **Fungsi:** apa yang dikerjakan dan apa yang tidak boleh dikerjakan.
2. **Data:** informasi apa yang disimpan dan digunakan.
3. **Mekanisme internal:** bagaimana sistem mengambil keputusan atau memproses sesuatu.
4. **API:** bagaimana sistem berkomunikasi dengan sistem lain.
5. **Alur kerja:** apa yang terjadi ketika sebuah kejadian berlangsung.
6. **Cara membangun:** urutan implementasi, pengujian, dan kriteria keberhasilan.

Ada satu prinsip yang harus kita pegang sejak awal:

> **Dunia adalah satu sistem yang saling memengaruhi, bukan kumpulan fitur yang berdiri sendiri.**

Contohnya, ketika seorang NPC kehilangan pekerjaan, dampaknya tidak boleh berhenti pada status pekerjaannya saja.

- Sistem ekonomi mengubah sumber pendapatannya.
- Sistem kebutuhan mendeteksi risiko kekurangan makanan.
- Sistem psikologi dapat memengaruhi stres dan rasa percaya dirinya.
- Sistem kognitif mengevaluasi pilihan berikutnya.
- Sistem memori menyimpan pengalaman kehilangan pekerjaan.
- Sistem hubungan sosial dapat menerima dampaknya.
- Sistem jadwal dan aktivitas mengubah rutinitasnya.
- Sistem dunia mencatat konsekuensi yang ditimbulkan.

Semua itu harus berasal dari satu kejadian yang valid, bukan AI yang mengarang beberapa perubahan secara terpisah.

---

# BLUEPRINT TEKNIS LENGKAP

# Hybrid Living World RPG

(Blueprint v1.0) (Engine-first) (Single-player) (AI pluggable)

## 1. Arsitektur utama

Kita pisahkan sistem menjadi beberapa modul, tetapi semuanya terhubung melalui satu pusat pengelolaan keadaan dunia dan kejadian.

**PLAYER INTERACTION**

Input pemain · Intent · Action · Response

**WORLD ORCHESTRATOR**

Mengatur urutan proses dan komunikasi antar sistem

**EVENT &amp; TRANSACTION SYSTEM**

Validasi · Perubahan keadaan · Causal links · Event log

**PERSISTENCE &amp; WORLD STATE**

PostgreSQL · Snapshot · Save/Load · Offline simulation

Diagram ini menunjukkan hubungan konseptual. Dalam implementasi, sistem tidak semuanya memanggil satu sama lain secara langsung. Mereka berkomunikasi melalui kontrak data, layanan, dan event agar tidak saling bergantung secara berlebihan.

### Aturan arsitektur

- `World Core` menjadi sumber kebenaran keadaan dunia.
- `World Orchestrator` mengatur urutan proses.
- `Event System` menjadi jalur resmi perubahan dunia.
- Setiap modul memiliki tanggung jawab dan batas akses yang jelas.
- AI tidak boleh mengubah database dunia secara langsung.
- Modul tidak boleh mengubah data milik modul lain tanpa melalui API atau transaksi yang ditentukan.
- Semua proses penting harus dapat ditelusuri penyebabnya.

## 2. Teknologi dan fondasi proyek

Untuk versi pertama, kita gunakan teknologi yang relatif sederhana dan sesuai dengan proyek berbasis JavaScript.

| Bagian | Teknologi |
|--------|--------|
| Bahasa utama | TypeScript |
| Runtime | Node.js 20+ |
| Database | PostgreSQL |
| Data fleksibel | JSONB |
| Semantic memory | pgvector, opsional |
| Validasi data | Zod |
| Pengujian | Node.js Test Runner |
| AI | Provider adapter |
| UI | Web/VN interface, terpisah dari engine |

Mengapa TypeScript? Karena sistem ini memiliki banyak objek yang saling terhubung. Kita perlu memastikan bentuk data antar modul konsisten. JavaScript tetap bisa digunakan, tetapi TypeScript membantu menangkap kesalahan kontrak sebelum program dijalankan.

### Struktur direktori



```text
living-world/
│
├── apps/
│   ├── game-interface/
│   └── world-runner/
│
├── packages/
│   ├── shared/
│   │   ├── types/
│   │   ├── contracts/
│   │   └── utilities/
│   │
│   ├── core-engine/
│   │   ├── world/
│   │   ├── time/
│   │   ├── scheduler/
│   │   ├── events/
│   │   ├── transactions/
│   │   └── rng/
│   │
│   ├── character-engine/
│   │   ├── identity/
│   │   ├── biology/
│   │   ├── needs/
│   │   ├── personality/
│   │   ├── lifecycle/
│   │   └── actions/
│   │
│   ├── psychology-engine/
│   │   ├── emotion/
│   │   ├── beliefs/
│   │   ├── motivation/
│   │   ├── conflicts/
│   │   └── development/
│   │
│   ├── cognition-engine/
│   │   ├── goals/
│   │   ├── planning/
│   │   ├── decision/
│   │   └── knowledge/
│   │
│   ├── memory-engine/
│   │   ├── working-memory/
│   │   ├── long-term/
│   │   ├── consolidation/
│   │   └── retrieval/
│   │
│   ├── society-engine/
│   │   ├── economy/
│   │   ├── relationships/
│   │   ├── factions/
│   │   └── politics/
│   │
│   ├── ecology-engine/
│   │   ├── environment/
│   │   ├── resources/
│   │   └── organisms/
│   │
│   ├── ai-engine/
│   │   ├── providers/
│   │   ├── enrichment/
│   │   ├── dialogue/
│   │   ├── reasoning/
│   │   └── validation/
│   │
│   ├── player-engine/
│   │   ├── intent/
│   │   ├── target-resolution/
│   │   └── interaction/
│   │
│   ├── persistence/
│   │   ├── repositories/
│   │   ├── migrations/
│   │   ├── snapshots/
│   │   └── offline-simulation/
│   │
│   └── world-inspector/
│
├── worlds/
│   └── living-village/
│       ├── world.config.json
│       ├── rules/
│       ├── species/
│       ├── locations/
│       └── content/
│
├── tests/
└── package.json
```



Jangan langsung membuat seluruh folder dan mengisi semuanya. Struktur ini adalah tujuan arsitektur. Kita akan mengimplementasikannya bertahap agar tidak membuat banyak kode yang belum memiliki fungsi.

---

## 3. Kontrak data: bahasa bersama semua sistem

Ini salah satu bagian terpenting. Kalau setiap modul memiliki pengertian sendiri tentang NPC, waktu, lokasi, atau kejadian, integrasi akan berantakan.

Kita buat kontrak bersama di `packages/shared`.

### 3.1 World State

World State adalah gambaran keadaan dunia pada saat tertentu.



```ts
interface WorldState {
  worldId: string;
  rulesetVersion: number;

  currentTime: WorldTime;

  locations: LocationState[];
  characters: CharacterState[];

  resources: ResourceState[];
  factions: FactionState[];

  activeEvents: ScheduledEvent[];
  revision: number;
}
```



Jangan menyimpan seluruh keadaan dunia sebagai satu JSON besar. Struktur di atas hanya gambaran konseptual. Di database, setiap entitas memiliki penyimpanan tersendiri.

### 3.2 Character State

Setiap NPC memiliki identitas tetap dan kondisi yang dapat berubah.



```ts
interface CharacterState {
  id: string;
  worldId: string;

  identity: CharacterIdentity;
  biology: BiologyState;

  personality: PersonalityState;
  psychology: PsychologyState;

  needs: NeedState[];
  goals: Goal[];
  beliefs: Belief[];

  knowledge: KnowledgeEntry[];
  memoryReferences: string[];

  relationships: Relationship[];
  skills: SkillState[];

  inventory: InventoryState;
  socialStatus: SocialStatus;

  currentLocationId: string;
  currentActivity?: string;

  lifeStatus: "alive" | "dead" | "missing";
  version: number;
}
```



**Penting:** `CharacterState` adalah gabungan data untuk kebutuhan sistem. Tidak semua modul boleh mengedit seluruh objek tersebut.

Contoh kepemilikan data:

| Data | Pemilik |
|--------|--------|
| Identitas dan usia | Character Engine |
| Kondisi fisik | Biology / Character Engine |
| Emosi dan konflik | Psychology Engine |
| Tujuan dan rencana | Cognition Engine |
| Memori dan pengetahuan | Memory Engine |
| Uang dan barang | Economy / Inventory service |
| Hubungan | Relationship service |
| Lokasi | World Core |
| Riwayat kejadian | Event System |

### 3.3 World Time

Jangan menggunakan waktu komputer sebagai waktu dunia.



```ts
interface WorldTime {
  year: number;
  month: number;
  day: number;

  hour: number;
  minute: number;

  tick: number;
}
```



Setiap dunia memiliki aturan kalender sendiri. Contohnya, dunia fantasi dapat memiliki 10 bulan, sementara dunia modern menggunakan kalender biasa.

Engine tetap membutuhkan satuan internal standar agar perhitungan dapat dilakukan secara konsisten.

### 3.4 Event Contract

Semua perubahan penting harus dapat dicatat sebagai event.



```ts
interface WorldEvent {
  id: string;
  worldId: string;

  type: string;
  timestamp: WorldTime;

  actorId?: string;
  targetIds: string[];

  cause: {
    type: string;
    eventIds: string[];
    description?: string;
  };

  payload: Record<string, unknown>;

  effects: {
    system: string;
    description: string;
  }[];

  seed?: string;
}
```



Contoh kejadian:



```ts
{
  id: "event_001",
  worldId: "village_01",
  type: "JOB_LOST",
  timestamp: {
    year: 1,
    month: 2,
    day: 10,
    hour: 9,
    minute: 0,
    tick: 500
  },
  actorId: "npc_001",
  targetIds: ["npc_001"],
  cause: {
    type: "EMPLOYER_DECISION",
    eventIds: ["event_000"]
  },
  payload: {
    jobId: "job_merchant_01",
    reason: "business_closed"
  },
  effects: []
}
```



Event di atas belum otomatis mengubah NPC. Ia baru menjadi catatan kejadian yang akan diproses oleh handler terkait.

### 3.5 Action Contract

NPC tidak boleh langsung mengubah dunia ketika mengambil keputusan.

Ia harus mengusulkan tindakan.



```ts
interface ActionProposal {
  id: string;
  actorId: string;

  actionType: string;

  targetId?: string;

  parameters: Record<string, unknown>;

  preconditions: string[];

  expectedEffects: string[];

  priority: number;
}
```



Contoh:



```ts
{
  id: "action_001",
  actorId: "npc_001",
  actionType: "FIND_WORK",
  parameters: {
    preferredOccupation: "farmer"
  },
  preconditions: [
    "character_alive",
    "character_can_travel"
  ],
  expectedEffects: [
    "possible_new_employment"
  ],
  priority: 80
}
```



Engine akan memeriksa apakah tindakan tersebut mungkin dilakukan, apakah sumber dayanya cukup, dan apakah aturan dunia mengizinkannya.

---

## 4. Sistem pusat: World Core dan Orchestrator

Ini adalah fondasi yang harus dibangun pertama.

### 4.1 World Core

Tanggung jawab:

- Memuat dan menyimpan keadaan dunia.
- Mengatur waktu.
- Mengetahui lokasi dan aturan dunia.
- Menyediakan akses baca terhadap keadaan dunia.
- Mengatur identitas dan versi entitas.
- Memastikan tidak ada perubahan dunia yang tidak valid.

World Core bukan tempat semua logika ditumpuk. Ia menyediakan layanan dasar untuk modul lainnya.

### 4.2 World Orchestrator

Orchestrator menentukan urutan sistem bekerja.

Misalnya, ketika waktu dunia bergerak satu jam:

1. Periksa event yang waktunya sudah tiba.
2. Perbarui kebutuhan NPC.
3. Periksa jadwal dan aktivitas.
4. Jalankan keputusan NPC yang perlu diproses.
5. Validasi tindakan.
6. Proses transaksi ekonomi atau interaksi.
7. Perbarui psikologi dan memori.
8. Proses perubahan lingkungan.
9. Catat event dan konsekuensinya.
10. Simpan snapshot bila diperlukan.

Urutan ini adalah urutan awal, bukan aturan mutlak untuk setiap event. Beberapa proses perlu berjalan dalam beberapa fase agar tidak terjadi ketergantungan melingkar.

Contoh: kebutuhan lapar yang berubah bisa memengaruhi keputusan mencari makanan, tetapi keputusan itu baru boleh dieksekusi setelah sistem ketersediaan makanan diperiksa.

### 4.3 Cara membangunnya

Buat file:

`core-engine/world/world-manager.ts`



```ts
export class WorldManager {
  constructor(
    private readonly stateRepository: StateRepository,
    private readonly eventBus: EventBus,
    private readonly clock: WorldClock
  ) {}

  async loadWorld(worldId: string) {
    return this.stateRepository.loadWorld(worldId);
  }

  async advanceWorld(worldId: string, minutes: number) {
    const world = await this.loadWorld(worldId);

    const nextTime = this.clock.advance(
      world.currentTime,
      minutes
    );

    return {
      worldId,
      previousTime: world.currentTime,
      nextTime
    };
  }
}
```



Ini baru kerangka awal. Belum ada perubahan permanen karena transaksi dan event belum dibuat.

**Tes pertama:** buat dunia kosong, jalankan waktu 60 menit, pastikan waktu maju tepat 60 menit dan tidak mengubah data lain.

---

## 5. Character Engine — kehidupan dasar NPC

Character Engine bertanggung jawab atas kondisi kehidupan NPC, bukan kepribadian atau cara mereka berpikir secara keseluruhan.

### 5.1 Sub-sistem

| Sub-sistem | Tanggung jawab |
|--------|--------|
| Identity | Identitas, usia, keluarga, asal |
| Biology | Kesehatan fisik, kondisi tubuh |
| Needs | Lapar, haus, istirahat, keselamatan |
| Lifecycle | Kelahiran, pertumbuhan, penuaan, kematian |
| Skills | Kemampuan dan pengalaman |
| Activities | Pekerjaan, makan, tidur, perjalanan |
| Inventory | Barang yang dimiliki dan digunakan |

### 5.2 Sistem kebutuhan

Setiap kebutuhan mempunyai nilai, ambang batas, laju perubahan, dan kondisi pemulihan.

Contoh model:



```ts
interface Need {
  id: string;
  value: number;

  minimum: number;
  maximum: number;

  changeRatePerHour: number;

  recoveryActions: string[];
  priorityWeight: number;
}
```



Misalnya:

- Lapar meningkat seiring waktu.
- Makan mengurangi rasa lapar.
- Kurang tidur meningkatkan kebutuhan istirahat.
- Istirahat mengurangi kebutuhan tersebut.
- Kekurangan kebutuhan tertentu bisa menimbulkan konsekuensi biologis.

Jangan menganggap semua kebutuhan memiliki skala dan laju yang sama. Rasa lapar, energi, keselamatan, dan kebutuhan sosial harus memiliki mekanisme berbeda.

Contoh perhitungan awal:

\[
N_{t+1} = \operatorname{clamp}(N_t + r\Delta t, 0, 100)
\]

Di sini `r` adalah laju perubahan per jam. Untuk kebutuhan yang nilainya makin tinggi berarti makin buruk, rumusnya bisa langsung digunakan. Untuk energi yang makin tinggi berarti makin baik, arah perubahannya dibalik.

Angka dan laju sebenarnya harus dikalibrasi melalui pengujian, bukan dianggap fakta biologis universal.

### 5.3 Sistem aktivitas

NPC perlu memiliki aktivitas yang benar-benar dapat dilakukan.

Contoh:



```text
SLEEP
EAT
WORK
TRAVEL
SOCIALIZE
REST
GATHER_RESOURCE
FIND_WORK
```



Setiap aktivitas harus mempunyai:

- Syarat pelaksanaan.
- Durasi atau kondisi berhenti.
- Lokasi yang diperlukan.
- Sumber daya yang dibutuhkan.
- Efek yang dihasilkan.
- Kemungkinan gagal.
- Event yang dihasilkan.

Misalnya `EAT` membutuhkan makanan, lokasi yang sesuai, dan kemampuan untuk makan. Jika makanan tidak tersedia, NPC tidak boleh mendapatkan pemulihan lapar hanya karena AI menuliskan narasi bahwa ia makan.

### 5.4 Cara membangun

Urutan:

1. Buat schema karakter.
2. Buat generator NPC berbasis seed.
3. Buat kebutuhan dasar.
4. Buat aktivitas tidur, makan, dan bekerja.
5. Buat sistem lokasi.
6. Hubungkan kebutuhan dengan aktivitas.
7. Hubungkan aktivitas dengan Event System.
8. Tes NPC hidup selama 30 hari tanpa pemain.

**Target keberhasilan:** NPC tidak hanya mempunyai jadwal, tetapi juga mampu mengubah aktivitas ketika kondisi berubah.

---

## 6. Psychology Engine — sistem psikologi mendalam

Sistem ini berbeda dari kebutuhan biologis.

Kebutuhan biologis menjawab:

*Apa yang dibutuhkan tubuh NPC?*

Psychology Engine menjawab:

*Bagaimana pengalaman, kepercayaan, emosi, dan konflik internal memengaruhi perilakunya?*

### 6.1 Komponen psikologi

**Psychological State**

**Personality**

Sifat relatif stabil dan kecenderungan perilaku.

**Emotion**

Kondisi emosional sementara dan penyebabnya.

**Motivation**

Keinginan, kepentingan, dan dorongan.

**Beliefs**

Keyakinan, nilai, dan asumsi.

**Internal Conflict**

Benturan keinginan, nilai, dan kewajiban.

**Development**

Perubahan karakter melalui pengalaman.

### 6.2 Personality

Personality menyimpan kecenderungan yang relatif stabil.

Contoh atribut:



```ts
interface PersonalityState {
  honesty: number;
  empathy: number;
  impulsivity: number;
  sociability: number;
  curiosity: number;
  assertiveness: number;
  riskTolerance: number;
  emotionalSensitivity: number;
}
```



Nilai atribut bukan label mutlak. Seseorang yang berani mengambil risiko tidak selalu mengambil risiko dalam semua keadaan.

Personality harus memengaruhi proses keputusan dengan mempertimbangkan situasi dan tujuan.

Contoh:

- NPC impulsif mungkin lebih cepat memilih tindakan yang memberi hasil langsung.
- NPC berhati-hati mungkin lebih banyak mempertimbangkan risiko.
- NPC yang sangat empatik dapat memberi bobot lebih besar pada kerugian yang dialami orang lain.

### 6.3 Emotion

Emosi harus memiliki penyebab, intensitas, dan perubahan seiring waktu.



```ts
interface EmotionState {
  type: string;
  intensity: number;

  sourceEventId?: string;
  targetId?: string;

  startedAt: WorldTime;
  decayRate: number;
}
```



Contohnya, NPC kehilangan pekerjaan. Kejadian itu dapat memunculkan rasa takut, kecewa, marah, atau lega, bergantung pada keadaan dan interpretasinya.

Jangan menetapkan satu emosi otomatis untuk semua NPC.

### 6.4 Beliefs

Keyakinan tidak sama dengan fakta dunia.



```ts
interface Belief {
  id: string;
  subject: string;
  proposition: string;

  confidence: number;

  evidenceMemoryIds: string[];
  sourceType: "witnessed" | "reported" | "inferred";

  createdAt: WorldTime;
  lastReviewedAt?: WorldTime;
}
```



Contoh:

NPC A percaya bahwa pedagang B mencuri uangnya.

Namun, itu belum tentu benar. Bisa jadi NPC A hanya mendengar rumor.

Perbedaan antara fakta dunia dan keyakinan NPC sangat penting agar sistem tidak menciptakan pengetahuan yang tidak dimiliki karakter.

### 6.5 Internal Conflict

Contoh:

NPC ingin meninggalkan desa karena tidak punya pekerjaan, tetapi orang tuanya sedang sakit.

Sistem konflik membandingkan beberapa motivasi:

- Keinginan memperoleh penghasilan.
- Tanggung jawab keluarga.
- Rasa takut meninggalkan rumah.
- Harapan mendapatkan pekerjaan lokal.

Hasilnya bukan sekadar angka yang menentukan satu emosi. Sistem akan menghasilkan konflik yang dapat dipertimbangkan oleh Cognitive Engine.

### 6.6 Cara membangun

Urutan implementasi:

1. Personality traits.
2. Emotion state.
3. Emotion trigger dari event.
4. Motivations.
5. Beliefs dan provenance.
6. Internal conflicts.
7. Perubahan psikologis melalui pengalaman.
8. Integrasi dengan sistem keputusan.

**Tes penting:** dua NPC dengan keadaan eksternal sama harus bisa merespons berbeda karena personality, pengalaman, dan keyakinannya berbeda.

---

## 7. Cognition Engine — otak pengambil keputusan NPC

Ini salah satu sistem paling penting. Ia menentukan apa yang ingin dilakukan NPC, mengapa, dan bagaimana caranya.

Cognition Engine bukan AI generatif. Ia harus dapat berjalan tanpa LLM.

### 7.1 Hierarki tujuan

**Life Goals**

Tujuan hidup jangka panjang

**Strategic Goals**

Tujuan besar yang mendukung kehidupan

**Operational Goals**

Target yang dapat dilaksanakan

**Immediate Actions**

Tindakan konkret saat ini

Contoh:



```text
Life Goal:
Memiliki kehidupan yang stabil.

Strategic Goal:
Memperoleh pekerjaan tetap.

Operational Goal:
Mencari pekerjaan di desa terdekat.

Immediate Action:
Mengunjungi toko yang sedang membutuhkan pekerja.
```



### 7.2 Goal Schema



```ts
interface Goal {
  id: string;
  characterId: string;

  description: string;
  category: string;

  parentGoalId?: string;

  priority: number;
  urgency: number;

  progress: number;

  status:
    | "active"
    | "blocked"
    | "completed"
    | "abandoned";

  requirements: string[];
  createdAt: WorldTime;
}
```



### 7.3 Decision Mechanism

Cognitive Engine mengambil beberapa kandidat tindakan, lalu mengevaluasinya.

Contoh formula awal:

\[
Score(a) =
w_gG(a) +
w_nN(a) +
w_pP(a) +
w_eE(a) -
w_rR(a) -
w_cC(a)
\]

Keterangan:

- \(G\): manfaat terhadap tujuan.
- \(N\): pengaruh terhadap kebutuhan.
- \(P\): kesesuaian personality.
- \(E\): pengaruh emosi dan konflik.
- \(R\): risiko tindakan.
- \(C\): biaya atau hambatan.

Bobot \(w\) dapat berbeda untuk setiap NPC dan aturan dunia.

Formula ini hanya model awal. Nantinya kita perlu menguji apakah NPC benar-benar menghasilkan perilaku yang masuk akal, bukan sekadar memilih skor tertinggi.

### 7.4 Planning

Setelah memilih tujuan, NPC membuat rencana.

Contoh:



```text
Tujuan:
Mendapatkan pekerjaan.

Rencana:
1. Cari informasi lowongan.
2. Tentukan lokasi.
3. Siapkan kebutuhan perjalanan.
4. Pergi ke lokasi.
5. Bertanya kepada pemilik toko.
6. Menunggu jawaban.

Jika gagal:
- Cari tempat lain.
- Mencoba pekerjaan berbeda.
- Meminta bantuan kenalan.
```



Rencana harus dapat berubah ketika dunia berubah.

### 7.5 Cara membangun

1. Buat goal hierarchy.
2. Buat kandidat tindakan dari Action Registry.
3. Buat evaluator.
4. Hubungkan kebutuhan dan psikologi.
5. Buat planner.
6. Buat sistem revisi rencana.
7. Buat pengambilan keputusan mandiri.
8. Tes NPC dengan kondisi yang berbeda.

**Kriteria keberhasilan:** NPC mampu memilih, menjalankan, membatalkan, dan mengganti rencana berdasarkan perubahan dunia.

---

## 8. Memory Engine — ingatan dan pengetahuan NPC

Memory Engine menyimpan apa yang dialami, diketahui, dan disimpulkan oleh NPC.

Jangan menyamakan memori dengan seluruh riwayat dunia. Dunia menyimpan fakta kejadian; NPC menyimpan informasi yang mereka alami atau peroleh.

### 8.1 Tiga lapisan memori

| Lapisan | Fungsi |
|--------|--------|
| Working Memory | Informasi yang sedang digunakan |
| Long-term Memory | Pengalaman yang disimpan |
| Compressed Memory | Pola dan kesimpulan dari pengalaman |

### 8.2 Memory Record



```ts
interface Memory {
  id: string;
  ownerId: string;

  eventId?: string;

  content: string;
  memoryType: string;

  timestamp: WorldTime;
  locationId?: string;

  sourceType:
    | "direct"
    | "reported"
    | "inferred";

  sourceCharacterId?: string;

  confidence: number;
  importance: number;
  emotionalImpact: number;

  relatedCharacterIds: string[];
  relatedBeliefIds: string[];
}
```



### 8.3 Proses pembentukan memori



```text
World Event
    ↓
Apakah NPC mengetahui kejadian?
    ↓
Apakah NPC melihat atau mendengar kejadian?
    ↓
Tentukan sumber informasi
    ↓
Evaluasi kepentingan
    ↓
Bentuk Memory Record
    ↓
Simpan ke Long-term Memory
    ↓
Konsolidasi menjadi pola bila relevan
```



Contoh:

NPC melihat seorang pedagang menipu pelanggan.

- NPC menyimpan pengalaman langsung.
- NPC bisa mengubah kepercayaan terhadap pedagang tersebut.
- NPC bisa menceritakannya kepada orang lain.
- Orang yang hanya mendengar cerita akan memiliki memori dengan sumber `reported`, bukan `direct`.

### 8.4 Memory Consolidation

Memori tidak boleh dihapus hanya karena sudah lama.

Konsolidasi mempertimbangkan:

- Kepentingan pengalaman.
- Dampak emosional.
- Pengulangan.
- Frekuensi diingat kembali.
- Relevansi dengan tujuan dan keyakinan.
- Jarak waktu.

Contoh hasil konsolidasi:



```text
Pengalaman:
Beberapa kali gagal mendapatkan pekerjaan.

Pola yang disimpulkan:
Kesempatan kerja di desa sangat terbatas.

Confidence:
0.72

Sumber:
memory_001
memory_004
memory_008
```



Kesimpulan tersebut tetap dapat salah dan harus bisa diperbarui.

### 8.5 Cara membangun

1. Buat penyimpanan memori.
2. Hubungkan event dengan NPC yang mengetahui kejadian.
3. Buat sumber dan tingkat keyakinan.
4. Buat retrieval berdasarkan relevansi.
5. Buat konsolidasi.
6. Buat pengaruh memori terhadap beliefs dan keputusan.
7. Uji rumor dan kesalahan informasi.

---

## 9. Relationship Engine — hubungan antar karakter

Hubungan tidak boleh hanya berupa angka seperti `friendship: 80`.

Hubungan perlu memiliki beberapa dimensi yang dapat berkembang berbeda.

### 9.1 Relationship Schema



```ts
interface Relationship {
  id: string;

  characterAId: string;
  characterBId: string;

  trust: number;
  affection: number;
  respect: number;
  familiarity: number;
  fear: number;
  resentment: number;

  relationshipType: string;

  sharedMemoryIds: string[];

  lastInteractionAt?: WorldTime;
}
```



Hubungan A terhadap B tidak selalu sama dengan hubungan B terhadap A.

Karena itu, sistem harus menyimpan perspektif masing-masing karakter secara terpisah.

### 9.2 Bagaimana hubungan berubah?

Contoh:

- A membantu B ketika sedang kesulitan.
- B mengingat bantuan tersebut.
- Kepercayaan B terhadap A meningkat.
- A mungkin merasa tindakannya tidak terlalu penting.
- Hubungan mereka berkembang secara tidak simetris.

Perubahan hubungan harus memiliki sumber kejadian.

Contoh event:



```text
CHARACTER_HELPED_CHARACTER
    ↓
Relationship Engine
    ↓
Evaluate context and history
    ↓
Update trust / affection / respect
    ↓
Create relationship change event
    ↓
Memory Engine stores experience
```



Jangan menggunakan rumus tetap seperti setiap bantuan selalu meningkatkan kepercayaan sebesar 10. Besar pengaruhnya bergantung pada konteks, ekspektasi, sejarah, dan interpretasi masing-masing NPC.

### 9.3 Fitur lanjutan

- Persahabatan.
- Keluarga.
- Romansa.
- Persaingan.
- Permusuhan.
- Utang budi.
- Ketergantungan.
- Pengkhianatan.
- Hubungan profesional.
- Hubungan politik.

**Tes:** dua karakter yang tidak pernah bertemu tidak boleh tiba-tiba memiliki hubungan personal, kecuali terdapat jalur informasi atau sejarah yang menjelaskannya.

---

## 10. Society Engine — masyarakat dan ekonomi

Sistem ini membuat dunia tidak hanya berisi NPC yang bergerak, tetapi masyarakat yang mempunyai struktur.

Kita pecah menjadi beberapa modul.

### 10.1 Economy Engine

Mengelola:

- Uang.
- Barang.
- Produksi.
- Konsumsi.
- Harga.
- Pekerjaan.
- Upah.
- Perdagangan.
- Persediaan.
- Permintaan dan penawaran.

Contoh sederhana:



```text
Petani menghasilkan 100 kg gandum.
        ↓
Gandum masuk ke persediaan.
        ↓
Pedagang membeli sebagian gandum.
        ↓
Pedagang menjual kepada penduduk.
        ↓
Penduduk mengonsumsi gandum.
        ↓
Persediaan berkurang.
        ↓
Harga dapat berubah.
        ↓
Petani mempertimbangkan produksi berikutnya.
```



### 10.2 Economic Transaction

Semua perubahan uang dan barang harus melalui transaksi.



```ts
interface EconomicTransaction {
  id: string;

  fromEntityId: string;
  toEntityId: string;

  currencyAmount?: number;

  itemTransfers: {
    itemId: string;
    quantity: number;
  }[];

  reason: string;
  timestamp: WorldTime;
}
```



Transaksi harus memeriksa:

- Saldo cukup.
- Barang tersedia.
- Kapasitas inventaris.
- Aturan perdagangan.
- Validitas penerima dan pengirim.

Transaksi harus atomik. Jangan sampai uang berkurang tetapi barang tidak berpindah.

### 10.3 Job System

Pekerjaan merupakan hubungan antara pekerja dan pemberi kerja.

Data yang diperlukan:

- Posisi pekerjaan.
- Persyaratan keterampilan.
- Jam kerja.
- Upah.
- Tempat kerja.
- Ketersediaan lowongan.
- Produktivitas.
- Kontrak dan status kerja.

Job System harus terhubung dengan Character Engine karena pekerjaan memengaruhi rutinitas, kebutuhan, pendapatan, keterampilan, dan kehidupan sosial.

### 10.4 Society dan Factions

Faksi dapat memiliki:

- Pemimpin.
- Anggota.
- Tujuan bersama.
- Sumber daya.
- Pengaruh.
- Hubungan dengan faksi lain.
- Aturan internal.
- Konflik.

NPC dapat bergabung atau meninggalkan faksi berdasarkan tujuan, hubungan, kebutuhan, dan keadaan sosial.

### 10.5 Cara membangun

Urutannya:

1. Item dan inventaris.
2. Uang dan transaksi.
3. Persediaan.
4. Produksi dan konsumsi.
5. Pekerjaan dan upah.
6. Perdagangan.
7. Harga.
8. Faksi dan struktur sosial.
9. Politik dan konflik.

Jangan mulai dengan ekonomi kompleks. Buat ekonomi sederhana yang konsisten dahulu. Ekonomi yang rumit tetapi tidak menjaga keseimbangan sumber daya justru akan menghasilkan dunia yang tidak masuk akal.

---

## 11. Ecology Engine — lingkungan yang ikut hidup

Sistem ini mengelola keadaan lingkungan dan sumber daya alam.

Contoh:

- Cuaca.
- Musim.
- Air.
- Tanaman.
- Hewan.
- Tanah.
- Sumber makanan.
- Bencana.
- Perubahan lingkungan.

### 11.1 Contoh alur ekologi



```text
Musim kemarau
    ↓
Ketersediaan air berkurang
    ↓
Pertumbuhan tanaman melambat
    ↓
Hasil panen menurun
    ↓
Persediaan pangan berkurang
    ↓
Harga pangan meningkat
    ↓
Kebutuhan ekonomi penduduk berubah
    ↓
NPC mengubah rencana hidupnya
```



Perhatikan bahwa Ecology Engine tidak perlu mengetahui bagaimana NPC merasa takut atau kecewa. Ia cukup mengeluarkan fakta tentang lingkungan dan sumber daya.

Sistem lain yang menggunakan fakta tersebut akan mengolah dampaknya.

### 11.2 Cara membangun

1. Buat lokasi dan lingkungan.
2. Buat resource nodes.
3. Buat laju regenerasi dan konsumsi.
4. Buat musim dan cuaca.
5. Hubungkan lingkungan dengan produksi.
6. Hubungkan sumber daya dengan ekonomi.
7. Hubungkan kekurangan sumber daya dengan kebutuhan NPC.

---

## 12. Action System — penghubung keputusan dengan dunia nyata

Ini merupakan bagian yang sering terlupakan.

NPC boleh mempunyai tujuan dan rencana, tetapi harus ada sistem yang menerjemahkannya menjadi tindakan yang benar-benar terjadi.

Kita buat `Action Registry`.

Contoh daftar tindakan:

| Action | Sistem yang digunakan |
|--------|--------|
| EAT | Character + Inventory |
| SLEEP | Character |
| WORK | Job + Economy |
| BUY\_ITEM | Economy |
| SELL\_ITEM | Economy |
| TALK | Interaction + Relationship |
| TRAVEL | World Core |
| FIND\_WORK | Cognition + Job |
| HELP\_CHARACTER | Relationship + Inventory |
| ATTACK | Combat + Biology |
| JOIN\_FACTION | Society |

### 12.1 Action Pipeline

### 12.2 Contoh kegagalan tindakan

NPC ingin membeli makanan.

- Ia memiliki uang.
- Ia menuju toko.
- Ternyata toko kehabisan stok.
- Transaksi tidak terjadi.
- NPC tidak kehilangan uang.
- Event `PURCHASE_FAILED` dicatat.
- NPC dapat mengubah rencana.
- Jika kebutuhan lapar mendesak, prioritasnya bisa meningkat.

Kegagalan adalah bagian dari simulasi, bukan kesalahan sistem.

---

## 13. AI Engine — kecerdasan tambahan, bukan penguasa dunia

AI digunakan untuk menghasilkan kualitas karakter dan narasi yang sulit dibuat dengan aturan sederhana.

Namun, AI tidak boleh menjadi sumber kebenaran dunia.

### 13.1 Empat layanan AI

| Layanan | Kegunaan |
|--------|--------|
| Character Enrichment | Memperkaya karakter hasil generator |
| Cognitive Assistance | Membantu interpretasi atau evaluasi situasi kompleks |
| Dialogue Generation | Menghasilkan percakapan |
| Narrative Generation | Mengubah kejadian menjadi narasi menarik |

### 13.2 AI Request Pipeline



```text
World State
    ↓
Context Retrieval
    ↓
Context Builder
    ↓
Prompt Construction
    ↓
LLM Provider
    ↓
Structured Output
    ↓
Schema Validation
    ↓
World Fact Validation
    ↓
Action Authorization
    ↓
Engine Execution
```



Contoh:

NPC ingin berbicara kepada pemain tentang kehilangan pekerjaannya.

AI menerima:

- Identitas NPC.
- Kondisi psikologis.
- Memori kehilangan pekerjaan.
- Hubungan dengan pemain.
- Informasi dunia yang diketahui NPC.
- Gaya bicara.

AI menghasilkan dialog.

AI tidak boleh tiba-tiba menetapkan bahwa NPC sudah mendapatkan pekerjaan baru, kecuali hal tersebut memang sudah terjadi melalui simulasi.

### 13.3 Provider Adapter

Buat antarmuka umum agar provider dapat diganti.



```ts
interface AIProvider {
  generateText(
    request: AIRequest
  ): Promise<AIResponse>;
}
```



Implementasi provider dapat berbeda, tetapi engine tidak boleh bergantung pada format khusus satu model.

### 13.4 AI dan determinisme

Respons LLM tidak selalu deterministik. Jadi hasil AI yang dipakai oleh dunia harus disimpan sebagai input eksternal yang tervalidasi.

Contoh:

- AI menghasilkan interpretasi dialog.
- Engine memvalidasi hasilnya.
- Hasil yang diterima disimpan.
- Replay berikutnya menggunakan hasil tersimpan, bukan meminta model menghasilkan ulang.

Dengan demikian, replay tidak berubah hanya karena model AI menghasilkan jawaban berbeda.

---

## 14. Player Engine — interaksi pemain dengan dunia

Pemain boleh menggunakan bahasa bebas.

Misalnya:

> Aku menemui pedagang itu, bertanya kenapa harga gandum naik, lalu menawarkan untuk membeli seluruh stoknya.

Input tersebut bisa mengandung beberapa maksud:

1. Pergi menemui pedagang.
2. Memulai percakapan.
3. Menanyakan harga.
4. Menawarkan pembelian.
5. Melakukan transaksi jika disetujui.

### 14.1 Input Pipeline



```text
Player Input
    ↓
Intent Detection
    ↓
Target Resolution
    ↓
Context Retrieval
    ↓
Action Decomposition
    ↓
World Validation
    ↓
Action Execution
    ↓
World Events
    ↓
NPC Reactions
    ↓
Narrative Response
```



### 14.2 Pisahkan niat dari hasil

Contoh:

Pemain mengatakan ingin membeli seluruh stok gandum.

Itu bukan berarti pembelian langsung terjadi.

Engine perlu memeriksa:

- Apakah pedagang ada di sana?
- Apakah pedagang bersedia menjual?
- Berapa stoknya?
- Berapa harganya?
- Apakah uang pemain cukup?
- Apakah transaksi sesuai aturan?

Jika syarat tidak terpenuhi, sistem menghasilkan kegagalan atau hasil alternatif.

### 14.3 AI untuk interpretasi

AI dapat membantu mengubah bahasa bebas menjadi intent terstruktur.

Namun, sistem harus memiliki fallback jika AI tidak tersedia.

Untuk MVP, kita dapat mulai dengan intent parser berbasis aturan dan kemudian menambahkan AI sebagai lapisan interpretasi.

---

## 15. Event System dan Causal Engine

Ini adalah mekanisme yang menyatukan semua sistem.

Setiap event penting harus memiliki:

- Identitas.
- Waktu.
- Aktor.
- Target.
- Penyebab.
- Dampak.
- Referensi event sebelumnya.

### 15.1 Event Flow

Contoh kejadian kehilangan pekerjaan:

**Pemberi kerja menutup toko**

JOB\_TERMINATED

**Character Engine**

Status pekerjaan NPC berubah.

**Economy**

Pendapatan berhenti.

**Psychology**

Evaluasi dampak emosional.

**Memory**

Pengalaman dicatat.

**Cognition**

Tujuan mencari pekerjaan.

**World Consequences**

NPC mengubah rencana, mencari pekerjaan, meminta bantuan, atau mengambil tindakan lain yang sesuai keadaan.

### 15.2 Hindari event loop

Satu event dapat menyebabkan event lain. Ini normal.

Namun, kita harus mencegah event saling memicu tanpa batas.

Contohnya:



```text
A menyebabkan B
B menyebabkan C
C menyebabkan A
A menyebabkan B lagi
```



Solusinya:

- Event memiliki ID dan parent ID.
- Handler memiliki batas kedalaman pemrosesan.
- Event yang sama tidak boleh diproses dua kali.
- Setiap handler harus idempotent jika memungkinkan.
- Proses yang tertunda dimasukkan ke scheduler.
- Event cascade harus dapat dihentikan dan dilanjutkan.

### 15.3 Transaction Manager

Perubahan keadaan dunia harus divalidasi dan dikomit secara atomik.

Gunakan transaksi database untuk:

- Memindahkan barang.
- Mengubah uang.
- Menetapkan pekerjaan.
- Mengubah lokasi.
- Menyelesaikan tindakan yang melibatkan beberapa entitas.

Jika salah satu syarat gagal, perubahan yang belum dikomit harus dibatalkan.

---

## 16. Scheduler dan simulasi waktu

NPC tidak perlu diproses setiap detik.

Kita gunakan pendekatan event-driven.

Contoh:



```text
08:00 NPC mulai bekerja
12:00 NPC istirahat makan
13:00 NPC kembali bekerja
17:00 NPC pulang
22:00 NPC tidur
```



Scheduler menyimpan kegiatan yang perlu terjadi.

### 16.1 Jenis pekerjaan scheduler

- Scheduled event: kegiatan pada waktu tertentu.
- Periodic process: proses berulang.
- Conditional event: terjadi ketika kondisi terpenuhi.
- Deferred event: menunggu kondisi atau waktu.
- Simulation tick: pemrosesan keadaan yang memang perlu diperbarui.

### 16.2 Adaptive Simulation Fidelity

Semua NPC tetap hidup dan mempunyai tujuan.

Yang berubah adalah kedalaman proses komputasinya.

| Fidelity | Proses |
|--------|--------|
| High | Perencanaan mendalam, memori relevan, konflik psikologis |
| Medium | Kebutuhan, tujuan, rutinitas, hubungan penting |
| Low | Perubahan kebutuhan agregat, jadwal, ekonomi dasar |

Misalnya:

- NPC sedang berbicara dengan pemain: High.
- NPC sedang bekerja di lokasi yang relevan: Medium atau High.
- NPC jauh dari pemain dan hanya menjalankan rutinitas: Low.

Jangan sampai fidelity rendah membuat NPC kehilangan hak untuk mengambil keputusan atau mengalami konsekuensi.

### 16.3 Offline simulation

Ketika pemain kembali:

1. Baca waktu terakhir tersimpan.
2. Hitung selisih waktu.
3. Ambil event yang jatuh tempo.
4. Jalankan rutinitas yang dapat dihitung secara agregat.
5. Simulasikan kejadian kompleks secara berurutan.
6. Proses konsekuensi.
7. Simpan hasil.
8. Buat ringkasan kejadian untuk pemain.

Offline simulation tidak boleh hanya membuat cerita seperti "NPC telah bekerja selama 5 hari". Sistem harus benar-benar menghitung hasil pekerjaan, pendapatan, konsumsi, perubahan hubungan, dan kejadian relevan.

---

## 17. Persistence — database dan penyimpanan

Kita gunakan PostgreSQL.

### 17.1 Tabel utama

| Tabel | Isi |
|--------|--------|
| worlds | Identitas dunia |
| world\_rules | Aturan dan versi dunia |
| locations | Lokasi |
| characters | Identitas NPC |
| character\_states | Kondisi NPC |
| personality\_traits | Personality |
| psychological\_states | Psikologi |
| goals | Tujuan |
| beliefs | Keyakinan |
| memories | Memori |
| relationships | Hubungan |
| inventories | Inventaris |
| items | Definisi barang |
| jobs | Pekerjaan |
| transactions | Transaksi ekonomi |
| factions | Faksi |
| resources | Sumber daya |
| events | Event log |
| event\_links | Hubungan sebab-akibat |
| schedules | Jadwal |
| world\_snapshots | Snapshot dunia |

### 17.2 Prinsip penyimpanan

- Data identitas tidak dicampur dengan kondisi yang berubah.
- Semua entitas memiliki ID stabil.
- Setiap dunia memiliki namespace atau `world_id`.
- Perubahan besar memiliki event.
- Snapshot digunakan untuk mempercepat pemuatan.
- Event log digunakan untuk audit dan replay.
- Schema database harus memiliki versi.

### 17.3 Snapshot dan replay

Jangan menghitung ulang seluruh sejarah dunia dari hari pertama setiap kali pemain membuka game.

Gunakan:



```text
Snapshot Hari 1
    ↓
Event 1–500
    ↓
Snapshot Hari 5
    ↓
Event 501–900
    ↓
Snapshot Hari 10
```



Ketika dunia dibuka, sistem mengambil snapshot terdekat kemudian menerapkan event setelah snapshot tersebut.

---

## 18. Cara semua sistem berkomunikasi

Bagian ini yang akan menentukan apakah blueprint ini benar-benar menjadi satu engine atau hanya sekumpulan modul.

Kita gunakan tiga jalur komunikasi.

### Jalur A — Direct Service Call

Digunakan ketika sebuah sistem membutuhkan jawaban langsung.

Contoh:

Cognition Engine ingin mengetahui apakah NPC mempunyai uang cukup untuk membeli makanan.



```ts
const balance = await economyService.getBalance(
  characterId
);
```



Cognition Engine tidak boleh langsung membaca atau mengubah tabel uang.

### Jalur B — Event Bus

Digunakan ketika suatu kejadian sudah terjadi dan sistem lain perlu merespons.

Contoh:



```ts
eventBus.publish({
  type: "JOB_LOST",
  actorId: "npc_001",
  targetIds: ["npc_001"]
});
```



Beberapa handler dapat menerima event yang sama:



```text
JOB_LOST
  ├── Character Handler
  ├── Economy Handler
  ├── Psychology Handler
  ├── Memory Handler
  └── Cognition Handler
```



### Jalur C — Transaction Manager

Digunakan ketika perubahan harus dilakukan bersama-sama dan tidak boleh setengah berhasil.

Contoh pembelian:



```text
Validasi saldo
    ↓
Validasi stok
    ↓
Kurangi uang pembeli
    ↓
Tambah uang penjual
    ↓
Kurangi stok penjual
    ↓
Tambah inventaris pembeli
    ↓
Commit transaksi
    ↓
Terbitkan PURCHASE_COMPLETED
```



Jika proses gagal sebelum commit, perubahan dibatalkan.

### 18.1 Kontrak antar sistem

| Pengirim | Penerima | Informasi |
|--------|--------|--------|
| Character | Needs | Kondisi tubuh |
| Needs | Cognition | Kebutuhan yang harus dipenuhi |
| Cognition | Action System | Usulan tindakan |
| Action System | World Core | Permintaan perubahan |
| World Core | Event System | Kejadian valid |
| Event System | Psychology | Pengalaman yang berdampak |
| Event System | Memory | Kejadian yang diketahui |
| Event System | Economy | Dampak ekonomi |
| Memory | Cognition | Informasi relevan |
| Psychology | Cognition | Emosi dan konflik |
| Relationship | Psychology | Konteks hubungan |
| Ecology | Economy | Ketersediaan sumber daya |
| AI Engine | Player Interface | Dialog dan narasi |
| Persistence | Semua modul | Data tersimpan |

### 18.2 Aturan untuk mencegah ketergantungan melingkar

Misalnya:

- Psychology boleh memberikan informasi kepada Cognition.
- Cognition boleh meminta informasi kepada Memory.
- Memory tidak boleh bergantung pada Cognition untuk menyimpan memori.
- Economy tidak boleh mengatur emosi NPC.
- AI tidak boleh langsung mengedit ekonomi atau psikologi.

Dengan begitu, setiap sistem punya tanggung jawab yang jelas.

---

# 19. Contoh simulasi lengkap: NPC kehilangan pekerjaan

Sekarang kita uji apakah arsitektur ini benar-benar saling terhubung.

Misalkan ada NPC bernama Arman.

Kondisi awal:

- Usia 30 tahun.
- Bekerja sebagai penjaga toko.
- Memiliki uang 100.
- Memiliki kebutuhan makan yang mulai meningkat.
- Mempunyai tanggungan keluarga.
- Personality cukup berhati-hati.
- Tujuan hidupnya adalah memiliki kehidupan yang stabil.

Toko tempatnya bekerja tutup.

## Simulasi perubahan kehidupan Arman

1. **World Event**
   
   Toko tutup dan pekerjaan Arman dihentikan.
   
   JOB\_TERMINATED
2. **Character Engine**
   
   Status pekerjaan berubah menjadi tidak bekerja. Jadwal kerja dihapus.
3. **Economy Engine**
   
   Pendapatan dari pekerjaan berhenti. Uang yang dimiliki tetap 100.
4. **Psychology Engine**
   
   Sistem mengevaluasi dampak kejadian berdasarkan personality, tanggungan keluarga, keyakinan, dan kondisi emosional sebelumnya.
5. **Memory Engine**
   
   Arman menyimpan pengalaman kehilangan pekerjaan sebagai pengalaman langsung.
6. **Cognition Engine**
   
   Tujuan mencari pekerjaan menjadi lebih mendesak. Rencana lama yang bergantung pada pekerjaan sebelumnya dievaluasi.
7. **Relationship Engine**
   
   Hubungan keluarga mungkin berubah setelah Arman berinteraksi dengan mereka. Tidak ada perubahan otomatis tanpa interaksi atau kejadian yang relevan.
8. **Action System**
   
   Arman memilih mencari pekerjaan, meminta bantuan, atau melakukan tindakan lain berdasarkan kemampuannya.
9. **World Simulation**
   
   Arman menjalankan rencana. Ia bisa berhasil, gagal, atau mengubah pilihan.
10. **Persistence**
    
    Seluruh perubahan dan penyebabnya disimpan.

Hal menariknya: kita tidak menentukan dari awal bahwa Arman pasti akan mendapatkan pekerjaan baru.

Mungkin ia berhasil. Mungkin ia gagal. Mungkin ia pindah desa. Mungkin ia bertengkar dengan keluarganya. Semua kemungkinan harus muncul dari keadaan, keputusan, kemampuan, dan kejadian yang benar-benar terjadi.

Itulah simulasi kehidupan yang kita inginkan.

---

# 20. Urutan pembangunan dari nol

Kita tidak akan membangun semua sistem sekaligus. Urutan pembangunan harus mengikuti ketergantungan teknisnya.

(Urutan implementasi yang direkomendasikan)

## Tahap 0 — Technical Foundation

**Tujuan:** membuat kerangka engine yang dapat menjalankan dunia deterministik.

| Pekerjaan | Hasil |
|--------|--------|
| Setup TypeScript dan Node | Proyek siap dijalankan |
| Shared contracts | Kontrak data bersama |
| Seeded RNG | Generator angka deterministik |
| World configuration | Dunia dapat dikonfigurasi |
| World Clock | Waktu dunia |
| Event Bus | Komunikasi event |
| Transaction Manager | Perubahan aman |
| Database | Penyimpanan awal |
| Test framework | Pengujian otomatis |

Tes akhir:

- Buat dunia.
- Simpan dunia.
- Tutup program.
- Buka kembali.
- Pastikan keadaan dunia sama.

## Tahap 1 — Character Foundation

**Tujuan:** NPC bisa hidup secara mandiri.

| Pekerjaan | Hasil |
|--------|--------|
| Character Schema | Struktur NPC |
| Character Generator | Pembuatan NPC |
| Biology | Kondisi tubuh |
| Needs | Kebutuhan dasar |
| Location System | Posisi NPC |
| Activity System | Aktivitas |
| Scheduler | Jadwal |
| Action Registry | Tindakan |

Tes akhir:

Buat 10 NPC, jalankan simulasi 30 hari, dan pastikan kebutuhan serta rutinitas mereka berkembang.

## Tahap 2 — Psychology dan Memory

**Tujuan:** NPC bukan hanya mesin jadwal.

| Pekerjaan | Hasil |
|--------|--------|
| Personality | Perbedaan karakter |
| Emotion | Emosi |
| Motivation | Dorongan |
| Beliefs | Keyakinan |
| Internal Conflict | Konflik |
| Memory | Ingatan |
| Consolidation | Pola pengalaman |
| Development | Perkembangan karakter |

Tes akhir:

Berikan pengalaman yang sama kepada NPC berbeda. Periksa apakah respons mereka berbeda karena faktor psikologis yang dapat ditelusuri.

## Tahap 3 — Cognition dan Autonomy

**Tujuan:** NPC dapat merencanakan dan mengambil keputusan.

| Pekerjaan | Hasil |
|--------|--------|
| Goal Hierarchy | Tujuan bertingkat |
| Action Evaluation | Penilaian tindakan |
| Decision Engine | Pemilihan keputusan |
| Planner | Perencanaan |
| Plan Revision | Perubahan rencana |
| Autonomous Scheduler | Keputusan mandiri |

Tes akhir:

NPC harus mampu menentukan tujuan, menjalankan rencana, mengalami kegagalan, lalu mencari alternatif tanpa bantuan pemain.

## Tahap 4 — Society dan Ecology

**Tujuan:** kehidupan NPC terhubung dengan lingkungan dan masyarakat.

| Pekerjaan | Hasil |
|--------|--------|
| Inventory | Barang |
| Economy | Uang dan perdagangan |
| Jobs | Pekerjaan |
| Production | Produksi |
| Consumption | Konsumsi |
| Relationships | Hubungan |
| Factions | Kelompok sosial |
| Ecology | Lingkungan |

Tes akhir:

Perubahan lingkungan harus dapat memengaruhi produksi, ekonomi, kebutuhan, dan keputusan NPC.

## Tahap 5 — AI Integration

**Tujuan:** dunia yang sudah berjalan dapat berinteraksi secara natural.

| Pekerjaan | Hasil |
|--------|--------|
| Provider Adapter | Dukungan berbagai model |
| Character Enrichment | Pendalaman karakter |
| Context Retrieval | Pengambilan konteks |
| Dialogue | Percakapan |
| Narrative | Narasi |
| Output Validation | Validasi respons AI |

Tes akhir:

AI dapat berbicara sebagai NPC dengan informasi yang benar-benar diketahui NPC, tanpa menciptakan fakta dunia baru.

## Tahap 6 — Persistence dan Offline Simulation

**Tujuan:** dunia tetap berkembang ketika pemain tidak bermain.

| Pekerjaan | Hasil |
|--------|--------|
| Snapshots | Penyimpanan keadaan |
| Event Replay | Pemulihan kejadian |
| Offline Advancement | Kemajuan waktu |
| Analytical Simulation | Simulasi agregat |
| Adaptive Fidelity | Optimasi komputasi |
| World Inspector | Pemeriksaan dunia |

Tes akhir:

Tinggalkan dunia selama beberapa hari simulasi, lalu buka kembali. NPC dan dunia harus mempunyai perubahan nyata yang dapat dijelaskan penyebabnya.

## Tahap 7 — Full RPG Interface

**Tujuan:** menghubungkan semua simulasi dengan pengalaman bermain.

- Input bahasa bebas.
- Intent detection.
- Dialog NPC.
- Eksplorasi.
- Inventaris pemain.
- Quest.
- Combat jika aturan dunia membutuhkannya.
- Riwayat kejadian.
- Ringkasan dunia.
- Visual Novel interface.

---

# 21. Standar pengujian dan validasi

Kita perlu membedakan tiga jenis pengujian.

### A. Unit Test

Menguji fungsi satu sistem.

Contoh:

- Apakah lapar bertambah dengan benar?
- Apakah transaksi menolak saldo tidak cukup?
- Apakah memory retrieval menemukan memori relevan?

### B. Integration Test

Menguji hubungan antarsistem.

Contoh:

- Kehilangan pekerjaan memengaruhi ekonomi.
- Kebutuhan lapar memengaruhi keputusan.
- Pengalaman memengaruhi keyakinan.
- Hubungan berubah setelah kejadian yang relevan.

### C. Simulation Test

Menguji perilaku dunia dalam jangka waktu panjang.

Contoh:

| Pengujian | Target awal |
|--------|--------|
| Jumlah NPC | 10 utama + 20 pendukung + 30 ambient |
| Durasi | 30 hari |
| Dunia offline | Minimal beberapa hari simulasi |
| NPC autonomy | Semua NPC menjalankan aktivitas mandiri |
| Memory | Memori penting tetap tersedia |
| Relationship | Hubungan berkembang melalui kejadian |
| Economy | Tidak menciptakan uang atau barang tanpa sumber |
| Determinism | Seed dan input sama menghasilkan hasil engine sama |

Angka tersebut merupakan target prototipe, bukan klaim kapasitas engine.

### Deterministic Replay

Ini wajib.

Jika kita menjalankan:



```text
Seed: 12345
World Config: Village v1
Initial NPCs: 10
Simulation: 30 days
```



Hasil simulasi harus sama ketika dijalankan ulang dengan input dan versi aturan yang sama.

Untuk mencapainya:

- Jangan menggunakan `Math.random()` pada logika simulasi.
- Gunakan seeded RNG.
- Urutan pemrosesan harus stabil.
- Gunakan waktu dunia, bukan waktu komputer.
- Simpan hasil keputusan AI yang memengaruhi dunia.
- Catat versi kode dan ruleset.
- Hindari operasi yang hasilnya bergantung pada urutan data yang tidak ditentukan.

---

# 22. Prototype pertama: Living Village

Kita mulai dengan satu desa sederhana. Tidak perlu langsung membuat dunia fantasi besar.



**Living Village — Prototype 001**

# 10

NPC utama

# 20

NPC pendukung

# 30

NPC ambient

# 30

Hari simulasi

**Isi dunia:**

- Rumah penduduk.
- Pasar.
- Ladang.
- Toko.
- Tempat kerja.
- Jalan dan area publik.
- Sumber air.
- Lingkungan sekitar desa.

NPC memiliki:

- Identitas dan keluarga.
- Pekerjaan atau sumber penghidupan.
- Kebutuhan dasar.
- Personality.
- Tujuan.
- Memori.
- Hubungan.
- Aktivitas harian.

Kita belum perlu membuat ratusan jenis aktivitas. Kita perlu membuktikan bahwa beberapa aktivitas sederhana dapat menghasilkan kehidupan yang berkembang secara alami.

---

# 23. Sistem pemeriksaan: World Inspector

Aku sangat menyarankan membuat alat ini sejak awal, meskipun antarmukanya sederhana.

Kenapa? Karena ketika ada kejadian aneh, kita harus bisa mengetahui penyebabnya.

Misalnya, NPC tiba-tiba meninggalkan keluarganya.

World Inspector harus bisa menunjukkan:



```text
NPC: Arman
Action: LEAVE_LOCATION

Reason:
- Goal: Find employment
- Current job: Unemployed
- Local opportunities: 0
- Alternative location: Nearby village

Relevant memories:
- Lost previous job
- Previous unsuccessful applications

Psychological context:
- Financial concern
- Family responsibility

Decision:
- Expected benefit > estimated risk

Result:
- Travel initiated
```



Kita juga perlu bisa melihat:

- Status NPC.
- Tujuan aktif.
- Rencana.
- Kebutuhan.
- Emosi.
- Memori.
- Hubungan.
- Aktivitas.
- Event history.
- Causal graph.
- Transaksi.
- Jadwal.

Tanpa alat ini, debugging simulasi kompleks akan sangat sulit.

---

# 24. Keputusan teknis yang harus dikunci

Ada beberapa hal yang menurutku harus ditetapkan sebelum mulai menulis engine dalam skala besar.

| Keputusan | Pilihan awal |
|--------|--------|
| Bahasa | TypeScript |
| Database | PostgreSQL |
| Arsitektur | Modular monolith |
| Komunikasi | Service API + Event Bus |
| Simulasi | Event-driven |
| Waktu | World clock |
| Randomness | Seeded RNG |
| Penyimpanan | Event log + snapshot |
| AI | Pluggable provider |
| NPC autonomy | Semua NPC |
| Psychology | Modular dan mendalam |
| Dunia | Configurable ruleset |
| Offline | Hybrid simulation |
| Multiplayer | Di luar cakupan v1 |

**Kenapa modular monolith?**

Karena kita sedang membuat engine yang kompleks, tetapi belum membutuhkan infrastruktur microservices. Memisahkan setiap sistem menjadi server berbeda sejak awal justru menambah masalah komunikasi, deployment, dan debugging.

Kita tetap bisa memisahkan modul secara ketat di dalam satu aplikasi. Kalau suatu hari membutuhkan server terpisah, batas modulnya sudah tersedia.

---

# 25. Hal yang jangan dibangun terlalu awal

Ada beberapa fitur yang terlihat menarik tetapi belum menjadi fondasi.

1. NPC dengan dialog sangat panjang.
2. Ribuan NPC.
3. Dunia multiplayer.
4. Peta dunia yang sangat besar.
5. Quest generator kompleks.
6. Combat yang detail.
7. Animasi dan visualisasi karakter.
8. Sistem politik yang sangat rumit.

Semua itu dapat dibangun kemudian. Fondasinya harus membuktikan bahwa dunia dan NPC benar-benar hidup tanpa harus terus-menerus dibantu AI.

---

# 26. Titik awal pembangunan yang konkret

Kita mulai dari M0, bukan langsung mengerjakan semua modul.

Urutan file pertama:



```text
src/
├── shared/
│   ├── types/
│   │   ├── world.ts
│   │   ├── character.ts
│   │   ├── event.ts
│   │   └── action.ts
│   │
│   └── contracts/
│       └── system-contract.ts
│
├── core/
│   ├── world-manager.ts
│   ├── world-clock.ts
│   ├── event-bus.ts
│   ├── transaction-manager.ts
│   └── seeded-rng.ts
│
├── persistence/
│   ├── database.ts
│   └── world-repository.ts
│
└── tests/
    ├── world.test.ts
    ├── clock.test.ts
    └── determinism.test.ts
```



### Definition of Done untuk M0

**Checklist M0** (/ selesai)

---

## Kesimpulan desain

Ada tiga hal yang menjadi tulang punggung proyek ini:

1. **World Core:** menjaga keadaan dunia dan aturan dasarnya.
2. **NPC Simulation:** membuat karakter memiliki kehidupan, kebutuhan, psikologi, memori, dan keputusan sendiri.
3. **Event &amp; Causality:** memastikan perubahan dari satu sistem benar-benar memengaruhi sistem lain melalui sebab-akibat yang valid.

AI berada di atas fondasi tersebut sebagai pengayaan kecerdasan dan interaksi, bukan sebagai mesin yang menentukan semua kejadian.

Menurutku, risiko terbesar proyek ini bukan kemampuan menghasilkan NPC yang pintar. Risiko terbesarnya adalah **integrasi dan konsistensi antar sistem**. Karena itu, kita harus menguji hubungan antar modul sejak M0, bukan menunggu seluruh fitur selesai.

**Langkah berikutnya yang paling tepat adalah membuat TDD implementasi M0 secara konkret:** struktur proyek yang benar-benar bisa dijalankan, instalasi dependensi, seluruh kontrak TypeScript, desain database awal, kode World Core, Event Bus, Transaction Manager, Seeded RNG, serta tes otomatis. Setelah M0 berjalan, kita lanjutkan M1 dengan pola yang sama, sampai setiap sistem bisa disambungkan dan diuji tanpa membongkar fondasi sebelumnya.

---

If you want, I can:

- Minta contoh implementasi modul Character Engine
- Jelaskan urutan pembangunan World Orchestrator
- Diskusikan metode validasi event dan tindakan NPC