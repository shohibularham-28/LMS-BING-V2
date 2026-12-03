/* =========================================================
 * REKAP SEMUA NILAI — Dashboard Guru
 * Mengunduh SEMUA nilai di LMS ke satu file Excel, SATU sheet,
 * disusun per kelas (blok per kelas, urut X → XI → XII):
 *   1) Input Manual      → tabel  nilai            (Input Nilai Massal / Rekap Nilai)
 *   2) Ujian Online      → tabel  hasil_ujian_lms  (Bank Soal, login LMS)
 *                          tabel  hasil_ujian      (Ujian HTML mandiri)
 *   3) Worksheet Individu→ tabel  hasil_worksheet  (jenis = 'individu')
 *
 * Bagian 1–3 di bawah adalah fungsi murni (tanpa DOM/Supabase) supaya bisa
 * diuji; bagian 4 adalah UI di guru.html (section-rekapsemua).
 * ========================================================= */
(function (root) {
  'use strict';

  const KKM = 75; // sama dengan batas Tuntas/Remidi di Rekap Nilai
  const LAIN = '__lain__';

  const GROUPS = {
    m: { label: 'INPUT MANUAL',       band: 'FF2E75B6', head: 'FFDDEBF7' },
    u: { label: 'UJIAN ONLINE',       band: 'FF7030A0', head: 'FFE4DFEC' },
    w: { label: 'WORKSHEET INDIVIDU', band: 'FF548235', head: 'FFE2EFDA' },
  };
  const GROUP_ORDER = ['m', 'u', 'w'];

  // ---------------------------------------------------------
  // Util
  // ---------------------------------------------------------
  function normName(s) {
    return String(s || '').toLowerCase().normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  // "X IPA 1", "X-IPA 1", "x ipa1" dianggap sama
  function normKelasLoose(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function prettySlug(s) {
    return String(s || '').replace(/[-_]+/g, ' ').trim().replace(/\b\w/g, c => c.toUpperCase());
  }
  function round2(n) { return Math.round(n * 100) / 100; }
  function toNum(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function tsOf(v) { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : 0; }
  const LEVEL_RANK = { X: 1, XI: 2, XII: 3 };
  function cmpKelas(a, b) {
    return ((LEVEL_RANK[a.level] || 9) - (LEVEL_RANK[b.level] || 9)) ||
      String(a.nama).localeCompare(String(b.nama), 'id', { numeric: true });
  }
  function colLetter(n) {
    let s = '';
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null; }

  // ---------------------------------------------------------
  // 1) BUILD — cocokkan semua nilai ke siswa, per kelas
  // ---------------------------------------------------------
  // data = { kelas, siswa, nilai, ujianLms, ujianMandiri, worksheet }
  // opts = { sources:{m,u,w}, filter:{type:'all'|'level'|'kelas', value} }
  function build(data, opts) {
    opts = opts || {};
    const src = Object.assign({ m: true, u: true, w: true, b: false }, opts.sources || {});
    const filter = opts.filter || { type: 'all' };

    const kelasList = (data.kelas || []).slice().sort(cmpKelas);
    const students = (data.siswa || []).filter(s => s.status !== 'pending');
    const kelasByLoose = new Map(kelasList.map(k => [normKelasLoose(k.nama), k]));
    const studentById = new Map(students.map(s => [s.id, s]));

    const byClass = new Map();       // kelas_id -> [student]
    const byClassName = new Map();   // kelas_id -> Map(normName -> [student])
    const byNameAll = new Map();     // normName -> [student]
    students.forEach(s => {
      const nn = normName(s.nama);
      if (!byNameAll.has(nn)) byNameAll.set(nn, []);
      byNameAll.get(nn).push(s);
      if (!s.kelas_id) return;
      if (!byClass.has(s.kelas_id)) byClass.set(s.kelas_id, []);
      byClass.get(s.kelas_id).push(s);
      if (!byClassName.has(s.kelas_id)) byClassName.set(s.kelas_id, new Map());
      const m = byClassName.get(s.kelas_id);
      if (!m.has(nn)) m.set(nn, []);
      m.get(nn).push(s);
    });

    // Cari siswa dari id akun (kalau ada), kalau tidak dari nama + kelas yang diketik.
    function resolve(ident) {
      if (ident.id && studentById.has(ident.id)) {
        const st = studentById.get(ident.id);
        if (st.kelas_id) return { student: st, kelas: null };
        return { student: null, kelas: null, reason: 'siswa belum punya kelas', nama: st.nama };
      }
      const kelas = kelasByLoose.get(normKelasLoose(ident.kelasText)) || null;
      const nn = normName(ident.nama);
      if (kelas) {
        const exact = (byClassName.get(kelas.id) || new Map()).get(nn) || [];
        if (exact.length === 1) return { student: exact[0], kelas };
        if (exact.length === 0 && nn) {
          // nama diketik sebagian ("Adinda" vs "Adinda Putri"): terima kalau hanya 1 kandidat
          const tok = nn.split(' ');
          const cand = (byClass.get(kelas.id) || []).filter(s => {
            const st = normName(s.nama).split(' ');
            return tok.every(t => st.includes(t)) || st.every(t => tok.includes(t));
          });
          if (cand.length === 1) return { student: cand[0], kelas };
        }
        return { student: null, kelas, reason: exact.length > 1 ? 'nama kembar di kelas ini' : 'nama tidak cocok dengan Daftar Siswa' };
      }
      const g = byNameAll.get(nn) || [];
      if (g.length === 1 && g[0].kelas_id) return { student: g[0], kelas: null };
      return { student: null, kelas: null, reason: `kelas "${ident.kelasText || '-'}" tidak dikenali` };
    }

    const targets = new Map();  // tkey -> {student|null, nama, note, blockKey, cells: Map(colKey -> {v, ts})}
    const blockCols = new Map(); // blockKey -> Map(colKey -> {key,label,group,firstTs}) — kolom hanya untuk kelas yang punya datanya
    const stats = {
      m: { read: 0, unmatched: 0 }, u: { read: 0, unmatched: 0 }, w: { read: 0, unmatched: 0 },
    };
    const unmatchedList = [];

    function addEntry(g, colKey, label, value, ts, ident, text) {
      const hasVal = value !== null || !!text;
      const r = resolve(ident);
      const blockKey = r.student ? r.student.kelas_id : (r.kelas ? r.kelas.id : LAIN);

      // Kolom didaftarkan di kelas ini walau nilainya kosong / baru 1 siswa yang mengerjakan
      if (!blockCols.has(blockKey)) blockCols.set(blockKey, new Map());
      const bc = blockCols.get(blockKey);
      const col = bc.get(colKey);
      if (!col) bc.set(colKey, { key: colKey, label, group: g, firstTs: ts });
      else if (ts && (!col.firstTs || ts < col.firstTs)) col.firstTs = ts;
      if (!hasVal) return;

      stats[g].read++;
      let tkey, target;
      if (r.student) {
        tkey = 's:' + r.student.id;
        target = targets.get(tkey);
        if (!target) targets.set(tkey, target = { student: r.student, nama: r.student.nama, note: '', blockKey, cells: new Map() });
      } else {
        stats[g].unmatched++;
        const nama = r.nama || ident.nama || '(tanpa nama)';
        tkey = 'x:' + blockKey + ':' + normName(nama) + ':' + (r.kelas ? '' : normKelasLoose(ident.kelasText));
        target = targets.get(tkey);
        if (!target) {
          targets.set(tkey, target = { student: null, nama, note: r.reason, blockKey, cells: new Map() });
          unmatchedList.push({ nama, kelas: ident.kelasText || '', alasan: r.reason, sumber: GROUPS[g].label });
        }
      }
      const old = target.cells.get(colKey);
      if (!old || ts >= old.ts) target.cells.set(colKey, { v: value !== null ? round2(value) : text, ts });
    }

    // ---- 1. Input manual (tabel nilai) ----
    if (src.m) {
      (data.nilai || []).forEach(r => {
        const jenis = String(r.jenis || '').trim();
        if (!jenis) return;
        addEntry('m', 'm:' + jenis, jenis, toNum(r.skor), tsOf(r.created_at), { id: r.siswa_id });
      });
    }
    // ---- 2. Ujian online ----
    if (src.u) {
      (data.ujianLms || []).forEach(r => {
        const judul = (r.bank_soal && r.bank_soal.judul) || 'Ujian (tanpa judul)';
        addEntry('u', 'ul:' + judul, judul, toNum(r.nilai), tsOf(r.created_at),
          { id: r.profile_id, nama: r.nama, kelasText: r.kelas });
      });
      (data.ujianMandiri || []).forEach(r => {
        addEntry('u', 'um:' + r.ujian_slug, String(r.ujian_slug || '(tanpa slug)'), toNum(r.nilai), tsOf(r.created_at),
          { nama: r.nama, kelasText: r.kelas });
      });
    }
    // ---- 3. Worksheet individu ----
    if (src.w) {
      (data.worksheet || []).forEach(r => {
        if (r.jenis !== 'individu') return;
        let v = toNum(r.nilai);
        const mx = toNum(r.nilai_maks);
        if (v !== null && mx && mx > 0) v = (v / mx) * 100; // samakan ke skala 0–100
        // worksheet tanpa nilai angka → tampilkan statusnya, supaya tetap kelihatan siapa yang mengerjakan
        const txt = v === null ? (r.status === 'selesai' ? 'Selesai' : 'Belum selesai') : '';
        addEntry('w', 'w:' + r.worksheet_slug, String(r.worksheet_slug || '(tanpa slug)'), v,
          tsOf(r.updated_at || r.created_at), { id: r.siswa_id, nama: r.nama, kelasText: r.kelas }, txt);
      });
    }

    // ---- Susun blok per kelas ----
    const targetsByBlock = new Map();
    targets.forEach(t => {
      if (!targetsByBlock.has(t.blockKey)) targetsByBlock.set(t.blockKey, []);
      targetsByBlock.get(t.blockKey).push(t);
    });

    function kelasLolos(k) {
      if (filter.type === 'kelas') return k.id === filter.value;
      if (filter.type === 'level') return k.level === filter.value;
      return true;
    }

    const groupOf = k => (k[0] === 'm' ? 'm' : (k[0] === 'w' ? 'w' : 'u'));
    function countFilled(g, a, b) {
      let n = 0;
      a.concat(b).forEach(t => t.cells.forEach((_, k) => { if (groupOf(k) === g) n++; }));
      return n;
    }

    // total bintang per siswa (1 baris tabel bintang = 1x kirim N bintang)
    const starsBy = new Map();
    if (src.b) (data.bintang || []).forEach(r => {
      const n = toNum(r.jumlah);
      if (n !== null && r.siswa_id) starsBy.set(r.siswa_id, (starsBy.get(r.siswa_id) || 0) + n);
    });

    const blocks = [];
    function makeBlock(key, nama, level, studentTargets, extraTargets) {
      const colMap = blockCols.get(key) || new Map();
      const cols = [...colMap.values()].sort((a, b) =>
        (GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group)) ||
        ((a.firstTs || 0) - (b.firstTs || 0)) || a.label.localeCompare(b.label, 'id'));
      const used = new Map(); // label unik per blok
      cols.forEach(c => {
        const n = (used.get(c.label) || 0) + 1;
        used.set(c.label, n);
        if (n > 1) c.label = `${c.label} (${n})`;
      });
      const mkRow = (t, extra) => {
        const vals = {};
        t.cells.forEach((c, k) => { vals[k] = c.v; });
        return { nama: t.nama, extra, note: t.note || '', vals, stars: t.student ? (starsBy.get(t.student.id) || 0) : 0 };
      };
      return {
        key, nama, level,
        studentCount: studentTargets.length,
        cols,
        rows: [
          ...studentTargets.map(t => mkRow(t, false)),
          ...extraTargets.map(t => mkRow(t, true)),
        ],
        counts: { // jumlah nilai TERISI per kelompok di kelas ini
          m: countFilled('m', studentTargets, extraTargets),
          u: countFilled('u', studentTargets, extraTargets),
          w: countFilled('w', studentTargets, extraTargets),
          extra: extraTargets.length,
        },
        starTotal: studentTargets.reduce((n, t) => n + (t.student ? (starsBy.get(t.student.id) || 0) : 0), 0),
      };
    }

    kelasList.filter(kelasLolos).forEach(k => {
      const roster = (byClass.get(k.id) || []).slice()
        .sort((a, b) => String(a.nama).localeCompare(String(b.nama), 'id'));
      const tlist = targetsByBlock.get(k.id) || [];
      const studentTargets = roster.map(s =>
        targets.get('s:' + s.id) || { student: s, nama: s.nama, note: '', blockKey: k.id, cells: new Map() });
      const extraTargets = tlist.filter(t => !t.student)
        .sort((a, b) => String(a.nama).localeCompare(String(b.nama), 'id'));
      blocks.push(makeBlock(k.id, k.nama, k.level, studentTargets, extraTargets));
    });
    if (filter.type === 'all' && targetsByBlock.has(LAIN)) {
      const extra = targetsByBlock.get(LAIN).sort((a, b) => String(a.nama).localeCompare(String(b.nama), 'id'));
      blocks.push(makeBlock(LAIN, 'DATA TIDAK DIKENALI — cek ejaan nama / kelas', '', [], extra));
    }

    return { blocks, stats, unmatched: unmatchedList, kkm: KKM, showStars: !!src.b };
  }

  // ---------------------------------------------------------
  // 2) LAYOUT — ubah model menjadi grid sel (belum terikat library Excel)
  // ---------------------------------------------------------
  function layout(model, meta) {
    meta = meta || {};
    const star = !!model.showStars;
    const rate = Number.isFinite(meta.rate) ? meta.rate : 0.1;
    const cells = [];   // {r,c,v,f,res,s}
    const merges = [];  // [r1,c1,r2,c2]
    const heights = {}; // r -> tinggi
    const cf = [];      // {ref, formula}
    const add = (r, c, v, s, extra) => cells.push(Object.assign({ r, c, v, s }, extra || {}));
    const RATE_REF = '$C$4'; // sel nilai per bintang (bisa diubah guru di Excel)

    // kolom ekor: Rata-rata | Bintang | Nilai Tambahan | NILAI AKHIR
    const tailLen = b => (b.cols.length ? 1 : 0) + (star ? 2 : 0) + (star && b.cols.length ? 1 : 0);

    let maxCols = 2;
    model.blocks.forEach(b => {
      const n = 2 + b.cols.length + tailLen(b);
      if (n > maxCols) maxCols = n;
    });
    const mergeTo = Math.max(maxCols, 8);

    let r = 1;
    add(r, 1, meta.title || 'REKAP NILAI SEMUA KELAS', 'title');
    merges.push([r, 1, r, mergeTo]); heights[r] = 26; r++;
    add(r, 1, meta.subtitle1 || '', 'subtitle');
    merges.push([r, 1, r, mergeTo]); r++;
    add(r, 1, meta.subtitle2 || '', 'subtitle');
    merges.push([r, 1, r, mergeTo]); r++;
    // baris 4: nilai per bintang (input) — dipakai semua rumus Nilai Tambahan
    if (star) {
      add(r, 1, 'Nilai per bintang ⭐', 'footLabel'); add(r, 2, null, 'footLabel'); merges.push([r, 1, r, 2]);
      add(r, 3, rate, 'rateInput');
      add(r, 4, '← bisa diubah; Nilai Tambahan & NILAI AKHIR ikut berubah otomatis', 'subtitle');
      merges.push([r, 4, r, mergeTo]);
    }
    r++;
    r++; // baris kosong

    model.blocks.forEach(b => {
      const nCols = b.cols.length;
      const lastCol = 2 + nCols + tailLen(b);
      const nReal = b.studentCount;
      const avgCol = nCols ? 2 + nCols + 1 : 0;
      const starCol = star ? 2 + nCols + (nCols ? 1 : 0) + 1 : 0;
      const addCol = star ? starCol + 1 : 0;
      const finalCol = star && nCols ? addCol + 1 : 0;

      // banner kelas
      const bannerTxt = b.key === LAIN
        ? b.nama
        : `KELAS ${b.nama}   ·   ${nReal} siswa` + (b.counts.extra ? `   ·   ⚠ ${b.counts.extra} nama tidak cocok` : '');
      for (let c = 1; c <= lastCol; c++) add(r, c, c === 1 ? bannerTxt : null, b.key === LAIN ? 'bannerWarn' : 'banner');
      if (lastCol > 1) merges.push([r, 1, r, lastCol]);
      heights[r] = 22; r++;

      // header
      const tailHead = (row1, row2) => { // kolom ekor (tinggi 1 baris atau 2 baris digabung)
        const put = (c, txt, st) => {
          add(row1, c, txt, st);
          if (row2 !== row1) { add(row2, c, null, st); merges.push([row1, c, row2, c]); }
        };
        if (avgCol) put(avgCol, 'Rata-rata', 'headAvg');
        if (star) { put(starCol, 'Bintang ⭐', 'headStar'); put(addCol, 'Nilai Tambahan', 'headStar'); }
        if (finalCol) put(finalCol, 'NILAI AKHIR', 'headFinal');
      };
      if (nCols) {
        const bandRow = r, headRow = r + 1;
        add(bandRow, 1, 'No', 'headBase'); add(headRow, 1, null, 'headBase'); merges.push([bandRow, 1, headRow, 1]);
        add(bandRow, 2, 'Nama Siswa', 'headBase'); add(headRow, 2, null, 'headBase'); merges.push([bandRow, 2, headRow, 2]);
        let c = 3, maxLen = 0;
        GROUP_ORDER.forEach(g => {
          const gc = b.cols.filter(x => x.group === g);
          if (!gc.length) return;
          gc.forEach((col, i) => {
            add(bandRow, c + i, i === 0 ? GROUPS[g].label : null, 'band:' + g);
            add(headRow, c + i, col.label, 'head:' + g);
            col.index = c + i;
            if (col.label.length > maxLen) maxLen = col.label.length;
          });
          if (gc.length > 1) merges.push([bandRow, c, bandRow, c + gc.length - 1]);
          c += gc.length;
        });
        tailHead(bandRow, headRow);
        heights[bandRow] = 30;
        heights[headRow] = Math.min(96, Math.max(30, Math.ceil(maxLen / 14) * 14 + 8));
        r += 2;
      } else {
        add(r, 1, 'No', 'headBase'); add(r, 2, 'Nama Siswa', 'headBase');
        tailHead(r, r);
        heights[r] = 20; r++;
      }

      // baris siswa
      const firstData = r;
      b.rows.forEach((row, i) => {
        add(r, 1, row.extra ? '!' : i + 1, 'no');
        add(r, 2, row.note ? `${row.nama}  [⚠ ${row.note}]` : row.nama, row.extra ? 'nameWarn' : 'name');
        if (row.extra) heights[r] = 30;
        const nums = [];
        b.cols.forEach(col => {
          const v = row.vals[col.key];
          if (v === undefined) add(r, col.index, null, 'score');
          else { add(r, col.index, v, 'score'); if (typeof v === 'number') nums.push(v); }
        });
        const a = nums.length ? avg(nums) : null;
        row._avg = a;
        if (nCols) {
          add(r, avgCol, null, 'scoreAvg', {
            f: `IFERROR(AVERAGE(${colLetter(3)}${r}:${colLetter(2 + nCols)}${r}),"")`,
            res: a === null ? '' : round2(a),
          });
        }
        if (star) {
          const st = row.stars || 0;
          const tambah = round2(st * rate);
          row._star = st; row._add = tambah;
          add(r, starCol, st, 'scoreStar');
          add(r, addCol, null, 'scoreStarAdd', { f: `${colLetter(starCol)}${r}*${RATE_REF}`, res: tambah });
          if (finalCol) {
            const fin = a === null ? null : round2(a + tambah);
            row._final = fin;
            add(r, finalCol, null, 'scoreFinal', {
              f: `IF(${colLetter(avgCol)}${r}="","",${colLetter(avgCol)}${r}+${colLetter(addCol)}${r})`,
              res: fin === null ? '' : fin,
            });
          }
        }
        r++;
      });
      const lastData = r - 1;

      // ringkasan kelas
      if (b.rows.length && (nCols || star)) {
        const stat = [
          ['Rata-rata kelas', c => `IFERROR(AVERAGE(${c}${firstData}:${c}${lastData}),"")`, a => avg(a)],
          ['Tertinggi',       c => `IF(COUNT(${c}${firstData}:${c}${lastData})=0,"",MAX(${c}${firstData}:${c}${lastData}))`, a => (a.length ? Math.max(...a) : null)],
          ['Terendah',        c => `IF(COUNT(${c}${firstData}:${c}${lastData})=0,"",MIN(${c}${firstData}:${c}${lastData}))`, a => (a.length ? Math.min(...a) : null)],
        ];
        stat.forEach(([label, fml, calc]) => {
          add(r, 1, label, 'footLabel'); add(r, 2, null, 'footLabel'); merges.push([r, 1, r, 2]);
          for (let c = 3; c <= lastCol; c++) {
            let nums;
            if (c === avgCol) nums = b.rows.map(x => x._avg);
            else if (c === starCol) nums = b.rows.map(x => x._star);
            else if (c === addCol) nums = b.rows.map(x => x._add);
            else if (c === finalCol) nums = b.rows.map(x => x._final);
            else { const key = b.cols.find(x => x.index === c).key; nums = b.rows.map(x => x.vals[key]); }
            nums = nums.filter(v => typeof v === 'number');
            const val = calc(nums);
            add(r, c, null, c === starCol ? 'footStar' : 'foot', { f: fml(colLetter(c)), res: val === null ? '' : round2(val) });
          }
          r++;
        });
        // nilai di bawah KKM → merah (kolom nilai & rata-rata, serta NILAI AKHIR)
        const lastScoreCol = avgCol || 0;
        if (nCols) {
          cf.push({
            ref: `${colLetter(3)}${firstData}:${colLetter(lastScoreCol)}${lastData}`,
            formula: `AND(ISNUMBER(${colLetter(3)}${firstData}),${colLetter(3)}${firstData}<${KKM})`,
          });
        }
        if (finalCol) {
          cf.push({
            ref: `${colLetter(finalCol)}${firstData}:${colLetter(finalCol)}${lastData}`,
            formula: `AND(ISNUMBER(${colLetter(finalCol)}${firstData}),${colLetter(finalCol)}${firstData}<${KKM})`,
          });
        }
      }
      r++; // baris kosong antar kelas
    });

    const widths = [];
    widths[1] = 6; widths[2] = 38;
    for (let c = 3; c <= mergeTo; c++) widths[c] = 16;

    return { cells, merges, heights, cf, widths, maxCols: mergeTo, lastRow: r };
  }

  // ---------------------------------------------------------
  // 3) WRITER — ExcelJS (berwarna & rapi); fallback SheetJS (polos)
  // ---------------------------------------------------------
  const thin = { style: 'thin', color: { argb: 'FFBFBFBF' } };
  const BORDER = { top: thin, left: thin, bottom: thin, right: thin };
  const solid = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const CENTER = { horizontal: 'center', vertical: 'middle', wrapText: true };

  function styleFor(s) {
    switch (s) {
      case 'title':     return { font: { bold: true, size: 16, color: { argb: 'FF1F3864' } }, alignment: { vertical: 'middle' } };
      case 'subtitle':  return { font: { italic: true, size: 10, color: { argb: 'FF595959' } }, alignment: { vertical: 'middle' } };
      case 'banner':    return { font: { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }, fill: solid('FF1F3864'), alignment: { vertical: 'middle' }, border: BORDER };
      case 'bannerWarn':return { font: { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }, fill: solid('FFC55A11'), alignment: { vertical: 'middle' }, border: BORDER };
      case 'headBase':  return { font: { bold: true }, fill: solid('FFD9D9D9'), alignment: CENTER, border: BORDER };
      case 'headAvg':   return { font: { bold: true }, fill: solid('FFFFE699'), alignment: CENTER, border: BORDER };
      case 'no':        return { alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };
      case 'name':      return { alignment: { vertical: 'middle' }, border: BORDER };
      case 'nameWarn':  return { font: { color: { argb: 'FF9C5700' } }, fill: solid('FFFFEB9C'), alignment: { vertical: 'middle', wrapText: true }, border: BORDER };
      case 'score':     return { numFmt: '0.00', alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };
      case 'scoreAvg':  return { numFmt: '0.00', font: { bold: true }, fill: solid('FFFFF2CC'), alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };
      case 'headStar':  return { font: { bold: true }, fill: solid('FFFFF2CC'), alignment: CENTER, border: BORDER };
      case 'headFinal': return { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: solid('FFC00000'), alignment: CENTER, border: BORDER };
      case 'scoreStar': return { numFmt: '0', alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };
      case 'scoreStarAdd': return { numFmt: '0.00', fill: solid('FFFFF2CC'), alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };
      case 'scoreFinal':return { numFmt: '0.00', font: { bold: true }, fill: solid('FFE2EFDA'), alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };
      case 'rateInput': return { numFmt: '0.00', font: { bold: true }, fill: solid('FFFFFF99'), alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };
      case 'footStar':  return { numFmt: '0.00', font: { bold: true }, fill: solid('FFF2F2F2'), alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };
      case 'foot':      return { numFmt: '0.00', font: { bold: true }, fill: solid('FFF2F2F2'), alignment: { horizontal: 'center', vertical: 'middle' }, border: BORDER };
      case 'footLabel': return { font: { bold: true }, fill: solid('FFF2F2F2'), alignment: { horizontal: 'right', vertical: 'middle' }, border: BORDER };
      default:
        if (s.startsWith('band:')) return { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: solid(GROUPS[s.slice(5)].band), alignment: CENTER, border: BORDER };
        if (s.startsWith('head:')) return { font: { bold: true }, fill: solid(GROUPS[s.slice(5)].head), alignment: CENTER, border: BORDER };
        return {};
    }
  }

  function applyStyle(cell, st) {
    if (st.font) cell.font = st.font;
    if (st.fill) cell.fill = st.fill;
    if (st.alignment) cell.alignment = st.alignment;
    if (st.border) cell.border = st.border;
    if (st.numFmt) cell.numFmt = st.numFmt;
  }

  function buildExcelJS(ExcelJS, grid) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'LMS Bahasa Inggris';
    wb.created = new Date();
    const ws = wb.addWorksheet('Rekap Nilai', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 0 }],
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    grid.widths.forEach((w, c) => { if (w) ws.getColumn(c).width = w; });
    grid.cells.forEach(x => {
      const cell = ws.getCell(x.r, x.c);
      if (x.f) cell.value = { formula: x.f, result: x.res };
      else if (x.v !== null && x.v !== undefined) cell.value = x.v;
      applyStyle(cell, styleFor(x.s));
    });
    grid.merges.forEach(m => ws.mergeCells(m[0], m[1], m[2], m[3]));
    Object.keys(grid.heights).forEach(r => { ws.getRow(Number(r)).height = grid.heights[r]; });
    // nilai di bawah KKM → merah (hanya sel berisi angka)
    grid.cf.forEach(rule => {
      try {
        ws.addConditionalFormatting({
          ref: rule.ref,
          rules: [{
            type: 'expression',
            formulae: [rule.formula],
            style: {
              font: { color: { argb: 'FF9C0006' } },
              fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFFC7CE' } },
            },
          }],
        });
      } catch (e) { console.warn('Conditional formatting dilewati:', e); }
    });
    return wb;
  }

  function buildSheetJS(XLSX, grid) {
    const aoa = [];
    for (let r = 0; r < grid.lastRow; r++) aoa.push([]);
    grid.cells.forEach(x => {
      const v = x.f ? x.res : x.v;
      aoa[x.r - 1][x.c - 1] = (v === null || v === undefined) ? '' : v;
    });
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!merges'] = grid.merges.map(m => ({ s: { r: m[0] - 1, c: m[1] - 1 }, e: { r: m[2] - 1, c: m[3] - 1 } }));
    ws['!cols'] = grid.widths.slice(1).map(w => ({ wch: w || 12 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Rekap Nilai');
    return wb;
  }

  const api = { KKM, LAIN, normName, normKelasLoose, prettySlug, build, layout, buildExcelJS, buildSheetJS, colLetter };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.RekapSemua = api;

  // =========================================================
  // 4) UI (hanya jalan di browser, di guru.html)
  // =========================================================
  if (typeof document === 'undefined') return;
  const $ = id => document.getElementById(id);
  if (!$('section-rekapsemua')) return;

  const escH = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'));

  // Supabase membatasi 1000 baris per query → ambil bertahap sampai habis.
  async function fetchAll(makeQuery) {
    const size = 1000;
    let all = [], from = 0;
    for (;;) {
      const { data, error } = await makeQuery().range(from, from + size - 1);
      if (error) throw error;
      all = all.concat(data || []);
      if (!data || data.length < size) break;
      from += size;
    }
    return all;
  }

  async function loadData(sources) {
    const sb = window.supabase;
    const [kelas, siswa] = await Promise.all([
      fetchAll(() => sb.from('kelas').select('id, nama, level').order('id')),
      fetchAll(() => sb.from('profiles').select('id, nama, kelas_id, status').eq('role', 'siswa').order('id')),
    ]);
    const data = { kelas, siswa, nilai: [], ujianLms: [], ujianMandiri: [], worksheet: [], bintang: [] };
    const jobs = [];
    if (sources.b) jobs.push(fetchAll(() => sb.from('bintang').select('siswa_id, jumlah').order('id')).then(r => { data.bintang = r; }));
    if (sources.m) jobs.push(fetchAll(() => sb.from('nilai').select('siswa_id, jenis, skor, created_at').order('id')).then(r => { data.nilai = r; }));
    if (sources.u) {
      jobs.push(fetchAll(() => sb.from('hasil_ujian_lms')
        .select('id, profile_id, nama, kelas, nilai, created_at, bank_soal:bank_soal_id ( judul )').order('id'))
        .then(r => { data.ujianLms = r; }));
      jobs.push(fetchAll(() => sb.from('hasil_ujian').select('id, ujian_slug, nama, kelas, nilai, created_at').order('id'))
        .then(r => { data.ujianMandiri = r; }));
    }
    if (sources.w) {
      jobs.push((async () => {
        const cols = 'id, worksheet_slug, jenis, nama, kelas, nilai, nilai_maks, status, created_at, updated_at';
        try {
          data.worksheet = await fetchAll(() => sb.from('hasil_worksheet').select(cols + ', siswa_id').eq('jenis', 'individu').order('id'));
        } catch (e) {
          // kolom siswa_id belum ada (MIGRASI_HASIL_WORKSHEET_RPC belum dijalankan) → cocokkan lewat nama + kelas
          data.worksheet = await fetchAll(() => sb.from('hasil_worksheet').select(cols).eq('jenis', 'individu').order('id'));
        }
      })());
    }
    await Promise.all(jobs);
    return data;
  }

  function readOptions() {
    const sel = $('rekapSemuaKelas').value || 'all';
    let filter = { type: 'all' };
    if (sel.startsWith('level:')) filter = { type: 'level', value: sel.slice(6) };
    else if (sel.startsWith('kelas:')) filter = { type: 'kelas', value: sel.slice(6) };
    return {
      filter,
      sources: { m: $('rekapSemuaM').checked, u: $('rekapSemuaU').checked, w: $('rekapSemuaW').checked, b: $('rekapSemuaB').checked },
      rate: (() => { const v = parseFloat(String($('rekapSemuaRate').value).replace(',', '.')); return Number.isFinite(v) && v >= 0 ? v : 0.1; })(),
      label: $('rekapSemuaKelas').selectedOptions[0]?.textContent || 'Semua Kelas',
    };
  }

  function setStatus(html) { $('rekapSemuaStatus').innerHTML = html; }

  async function fillKelasSelect() {
    const sel = $('rekapSemuaKelas');
    try {
      const kelas = (await fetchAll(() => window.supabase.from('kelas').select('id, nama, level').order('id'))).sort((a, b) =>
        ((LEVEL_RANK[a.level] || 9) - (LEVEL_RANK[b.level] || 9)) || String(a.nama).localeCompare(String(b.nama), 'id', { numeric: true }));
      let html = '<option value="all">Semua Kelas</option>';
      ['X', 'XI', 'XII'].forEach(lv => {
        const ks = kelas.filter(k => k.level === lv);
        if (!ks.length) return;
        html += `<option value="level:${lv}">Semua Kelas Tingkat ${lv}</option>`;
        html += `<optgroup label="Kelas Tertentu — Tingkat ${lv}">` +
          ks.map(k => `<option value="kelas:${k.id}">${escH(k.nama)}</option>`).join('') + '</optgroup>';
      });
      sel.innerHTML = html;
    } catch (e) {
      sel.innerHTML = '<option value="all">Semua Kelas</option>';
    }
  }

  function renderPreview(model) {
    const rows = model.blocks.map(b => `
      <tr>
        <td>${escH(b.nama)}</td>
        <td style="text-align:center;">${b.studentCount}</td>
        <td style="text-align:center;">${b.counts.m}</td>
        <td style="text-align:center;">${b.counts.u}</td>
        <td style="text-align:center;">${b.counts.w}</td>
        ${model.showStars ? `<td style="text-align:center;">${b.starTotal}</td>` : ''}
        <td style="text-align:center;${b.counts.extra ? 'color:#b45309;font-weight:700;' : ''}">${b.counts.extra}</td>
      </tr>`).join('');
    const s = model.stats;
    const nExtra = model.blocks.reduce((n, b) => n + b.counts.extra, 0);
    let html = `
      <div class="hint" style="margin:14px 0;">
        Terbaca dari database (semua kelas): <b>${s.m.read}</b> nilai input manual · <b>${s.u.read}</b> nilai ujian online · <b>${s.w.read}</b> nilai worksheet individu.
        ${nExtra ? `<br>⚠ <b>${nExtra}</b> nama pada kelas yang ditampilkan tidak bisa dicocokkan ke Daftar Siswa — nilainya tetap ikut diunduh (baris kuning di blok kelasnya).` : ''}
      </div>
      <div class="table-responsive">
        <table class="grade-table">
          <thead><tr><th>Kelas</th><th>Siswa</th><th>Nilai Manual</th><th>Nilai Ujian Online</th><th>Nilai Worksheet</th>${model.showStars ? '<th>Total Bintang</th>' : ''}<th>Nama Tidak Cocok</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="6" style="text-align:center;color:#888;">Tidak ada kelas.</td></tr>'}</tbody>
        </table>
      </div>`;
    if (model.unmatched.length) {
      const shown = model.unmatched.slice(0, 40);
      html += `
        <div class="section-label" style="margin-top:22px;">Nama yang tidak cocok (perbaiki ejaan / kelas supaya masuk ke baris siswa)</div>
        <div class="table-responsive">
          <table class="grade-table">
            <thead><tr><th>Nama diketik</th><th>Kelas diketik</th><th>Sumber</th><th>Alasan</th></tr></thead>
            <tbody>${shown.map(u => `<tr><td>${escH(u.nama)}</td><td>${escH(u.kelas || '-')}</td><td>${escH(u.sumber)}</td><td>${escH(u.alasan)}</td></tr>`).join('')}</tbody>
          </table>
        </div>` + (model.unmatched.length > shown.length ? `<div class="hint">…dan ${model.unmatched.length - shown.length} lainnya (lengkap di file Excel).</div>` : '');
    }
    $('rekapSemuaPreview').innerHTML = html;
  }

  async function prepare() {
    const opt = readOptions();
    if (!opt.sources.m && !opt.sources.u && !opt.sources.w) {
      setStatus('<span style="color:#b91c1c;">Pilih minimal satu sumber nilai.</span>');
      return null;
    }
    setStatus('Memuat data nilai dari database…');
    const data = await loadData(opt.sources);
    const model = build(data, { sources: opt.sources, filter: opt.filter });
    return { model, opt };
  }

  async function onPreview() {
    const btns = [$('btnRekapSemuaMuat'), $('btnRekapSemuaDownload')];
    btns.forEach(b => { b.disabled = true; });
    try {
      const p = await prepare();
      if (!p) return;
      renderPreview(p.model);
      setStatus('');
    } catch (e) {
      console.error(e);
      setStatus('<span style="color:#b91c1c;">Gagal memuat: ' + escH(e.message || e) + '</span>');
    } finally { btns.forEach(b => { b.disabled = false; }); }
  }

  async function onDownload() {
    const btns = [$('btnRekapSemuaMuat'), $('btnRekapSemuaDownload')];
    btns.forEach(b => { b.disabled = true; });
    try {
      const p = await prepare();
      if (!p) return;
      renderPreview(p.model);
      if (!p.model.blocks.length) { setStatus('<span style="color:#b91c1c;">Tidak ada kelas untuk diunduh.</span>'); return; }

      const tgl = new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
      const grid = layout(p.model, {
        rate: p.opt.rate,
        title: 'REKAP NILAI SEMUA KELAS — BAHASA INGGRIS' + (p.opt.filter.type === 'all' ? '' : '  (' + p.opt.label + ')'),
        subtitle1: `Diunduh ${tgl}  ·  Nilai di bawah KKM ${KKM} diberi warna merah  ·  Kolom "Rata-rata" = rata-rata semua nilai pada baris itu`,
        subtitle2: 'Nilai worksheet dikonversi ke skala 0–100  ·  Jika ada beberapa nilai untuk penilaian yang sama, dipakai yang terbaru  ·  Sel kosong = belum ada nilai  ·  "Selesai"/"Belum selesai" = worksheet tanpa nilai angka' +
          (p.model.showStars ? `  ·  NILAI AKHIR = Rata-rata + (jumlah bintang × ${p.opt.rate})` : ''),
      });

      const iso = new Date().toISOString().slice(0, 10);
      const slug = p.opt.filter.type === 'all' ? 'Semua-Kelas' : p.opt.label.replace(/[^\w]+/g, '_');
      const filename = `Rekap-Nilai_${slug}_${iso}.xlsx`;

      if (typeof ExcelJS !== 'undefined') {
        const wb = buildExcelJS(ExcelJS, grid);
        const buf = await wb.xlsx.writeBuffer();
        const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        setStatus('✅ File Excel berhasil dibuat.');
      } else if (typeof XLSX !== 'undefined') {
        XLSX.writeFile(buildSheetJS(XLSX, grid), filename);
        setStatus('✅ File Excel dibuat (tanpa warna — pustaka ExcelJS gagal dimuat, cek koneksi internet).');
      } else {
        setStatus('<span style="color:#b91c1c;">Pustaka Excel belum termuat. Muat ulang halaman lalu coba lagi.</span>');
      }
    } catch (e) {
      console.error(e);
      setStatus('<span style="color:#b91c1c;">Gagal membuat file: ' + escH(e.message || e) + '</span>');
    } finally { btns.forEach(b => { b.disabled = false; }); }
  }

  $('btnRekapSemuaMuat').addEventListener('click', onPreview);
  $('btnRekapSemuaDownload').addEventListener('click', onDownload);
  fillKelasSelect();
})(typeof window !== 'undefined' ? window : globalThis);
