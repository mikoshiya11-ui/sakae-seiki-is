// ---- 作業開始印刷セット（作業票表紙・手配チェックシート・カンバン）で共通して使う読み込み・整形処理。
// 品番別作業票データ（sakaeIS_buhinhyoMock_v1_<品番>）を唯一の基準データとして読み込む。
// 作業票_モック.html側のARRANGEMENT_CHECK_ITEMS（現物「生産管理手配チェックシート」の12項目）と
// 同じキー・並び順・目安日数で保つこと（どちらかだけ直しても揃わなくなるため、変更時は両方に反映する）。
window.sakaeWorkStartPrint = (function(){
  // 案件に紐づく保存キーの作り方は、全画面共通の窓口（_sakaeSync.js 冒頭の sakaeKeys）に集約してある。
  // 品番が無いときに末尾を付けない従来の動きも、そのまま共通側（productKeyNs）が持っている。
  function storageKeyFor(productNo){ return window.sakaeKeys.productKeyNs('buhinhyo', productNo); }

  function esc(s){
    return (s==null?'':s).toString().replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  const ARRANGEMENT_CHECK_ITEMS = [
    { key:'designDrawing',            label:'設計図面',             days:1  },
    { key:'suppliedMaterial',         label:'材料手配(支給材料)',   days:2  },
    { key:'purchasedMaterial',        label:'材料手配(購入材料)',   days:3  },
    { key:'scheduleCreation',         label:'日程表作成',           days:2  },
    { key:'workOrderCreation',        label:'作業票作成',           days:3  },
    { key:'drawingIssue',             label:'出図',                 days:3  },
    { key:'suppliedPartsRequest',     label:'支給品申請',           days:5  },
    { key:'purchasedPartsArrange',    label:'購入品手配',           days:5  },
    { key:'outsourcingArrange',       label:'加工外注手配',         days:6  },
    { key:'materialArrivalCheck',     label:'材料入荷チェック',     days:4  },
    { key:'purchasedArrivalCheck',    label:'購入品入荷チェック',   days:10 },
    { key:'outsourcingArrivalCheck',  label:'加工外注入荷チェック', days:null },
  ];

  function loadBs(productNo){
    if(!productNo) return null;
    try{
      const got = window.sakaeKeys.readProductData('buhinhyo', productNo);
      if(got.value) return JSON.parse(got.value);
    }catch(e){}
    return null;
  }
  // ---- 作業票データを丸ごと書き戻す saveBs() は廃止した（2026-08-28）。
  // 画面が開いた時点の古い内容で全体を上書きするため、その間に別画面・別端末で変わった
  // 工程日程・days・工数まで巻き戻していた。担当する項目だけを保存する形（下の関数）へ置き換え、
  // 将来また同じ書き方が使われないよう、関数ごと残さないことにした。 ----

  // ---- 手配チェック（arrangementCheck）だけを保存する。
  // 保存の直前に作業票データを読み直し、そこへ arrangementCheck だけを載せて書き戻す。
  // これにより、この画面を開いた後に別画面・別端末で変わった工程日程・工数・部品などを
  // 巻き戻さない（この画面が担当しているのは arrangementCheck だけであるため）。
  // 戻り値は書き込んだ最新の作業票データ。読み直せなかった場合は null を返し、何も書かない。 ----
  function saveArrangementCheck(productNo, ac){
    if(!productNo || !ac) return null;
    let got = null;
    try{ got = window.sakaeKeys.readProductData('buhinhyo', productNo); }catch(e){ got = null; }
    if(!got || !got.value) return null;
    let latest = null;
    try{ latest = JSON.parse(got.value); }catch(e){ return null; }
    if(!latest) return null;
    latest.arrangementCheck = ac;
    // 保存先の決定と touch migration は共通層に一本化する。
    // 因果同期（SYNC-RACE-01）：この保存は「いま読んだテキスト（got.value）」を基にした変更＝derived として親を明示する
    const res = window.sakaeKeys.writeProductData('buhinhyo', productNo, JSON.stringify(latest), { kind: 'derived', parentText: got.value });
    if(!res || !res.ok) return null;
    return latest;
  }
  // ★2026-12-15：連絡書の科目 → 手配チェックの区分（表示だけ。保存はしない）。対応の無い科目は ''＝写さない
  const SUBJECT_TO_CATEGORY = { '新作':'新作', '改造':'修改', '修理':'修改', '修正':'修改' };
  function categoryFromSubject(subject){ return SUBJECT_TO_CATEGORY[String(subject || '').trim()] || ''; }
  function ensureArrangementCheck(bs){
    bs.arrangementCheck = bs.arrangementCheck || { category:'新作', inputDate:'', items:{}, approvedBy:'', createdBy:'' };
    bs.arrangementCheck.items = bs.arrangementCheck.items || {};
    ARRANGEMENT_CHECK_ITEMS.forEach(def=>{
      if(!bs.arrangementCheck.items[def.key]) bs.arrangementCheck.items[def.key] = { deadline:'', completedDate:'', checkedBy:'', procedure:'' };
      // procedure（手順）は後から追加した項目。既存データには無いため、ここで補う（既存の値は触らない）
      if(bs.arrangementCheck.items[def.key].procedure == null) bs.arrangementCheck.items[def.key].procedure = '';
    });
    return bs.arrangementCheck;
  }

  // ---- 土日だけを除外する簡易営業日計算。現物Excel「生産管理手配チェックシート」の目安日時・期限の
  // 実データ（入力日2026-07-13(月)を起点に、目安5日→期限07-20(月)、目安10日→期限07-27(月)等）と
  // 突き合わせて一致することを確認済み。祝日は考慮しない簡易版（作業指示書8.6の方針どおり）。----
  function addBusinessDays(dateStr, days){
    if(!dateStr || days==null || days==='') return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if(!m) return '';
    const d = new Date(Number(m[1]), Number(m[2])-1, Number(m[3]));
    let added = 0;
    while(added < days){
      d.setDate(d.getDate()+1);
      const dow = d.getDay();
      if(dow!==0 && dow!==6) added++;
    }
    return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  }
  function fmtDateJp(s){
    if(!s) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if(!m) return s;
    return m[1]+'/'+m[2]+'/'+m[3];
  }

  // ---- 実働時間（実績）：工程の「見積工数」ではなく、実績入力_モック.html（sakaeIS_jissekiLog_v1）に
  // 実際に記録された段取／有人／無人／夜間の各時間を、この品番に一致する分だけ合計する。
  // 実績が1件も無ければnullを返す（呼び出し側は空欄表示にすること。0時間と実績無しを区別するため）。----
  const JISSEKI_LOG_KEY = 'sakaeIS_jissekiLog_v1';
  function sumActualHours(productNo){
    if(!productNo) return null;
    let list;
    try{
      const raw = localStorage.getItem(JISSEKI_LOG_KEY);
      list = raw ? JSON.parse(raw) : [];
    }catch(e){ return null; }
    const rows = (list||[]).filter(e=> e && e.productNo === productNo);
    if(!rows.length) return null;
    let sum = 0;
    rows.forEach(e=>{
      sum += (Number(e.setupHours)||0) + (Number(e.mannedHours)||0) + (Number(e.unmannedHours)||0) + (Number(e.nightHours)||0);
    });
    return sum;
  }

  return { storageKeyFor, esc, ARRANGEMENT_CHECK_ITEMS, loadBs, saveArrangementCheck, ensureArrangementCheck, categoryFromSubject, addBusinessDays, fmtDateJp, sumActualHours };
})();
