"use strict";
/* Japanse zinnen voor /click-joints/joint-check/pagina.js; laadt daarvoor. Zelfde namen als T in dat bestand.
   Rechts in MELDING de Japanse zin, links het begin van de Engelse melding uit lezer.js of gewrichten.js. */
(function () {
  const KAPOT = "このファイルを読み込めませんでした。.vrm か .glb で、もう一度書き出してみてください。";
  const NAAM = { SHOULDER: "肩", ELBOW: "ひじ", HIP: "股関節", KNEE: "ひざ", NECK: "首" };
  const MELDING = [
    [/^This is not a binary \.glb file/, "正しい .vrm / .glb ファイルではないようです。もう一度書き出してみてください。"],
    [/^The file looks cut off/, "ファイルが途中で切れているようです。もう一度書き出してみてください。"],
    [/^No model found in this \.glb file/, "このファイルには3Dモデルが見つかりませんでした。"],
    [/^This \.glb is compressed/, "このファイルは圧縮されています。Blenderで開き、圧縮をオフにして書き出し直してください。"],
    [/^This \.glb uses sparse data/, "このファイルは、このページではまだ読み込めない形式のデータ（sparse）を使っています。"],
    [/^The mesh data sits outside this file/, "メッシュのデータがこのファイルに入っていません。1つの .glb ファイルとして書き出してください。"],
    [/^No faces found in this file/, "このファイルには面（ポリゴン）が見つかりませんでした。"],
    [/^The file contains broken coordinates/, "ファイルの座標データが壊れています。もう一度書き出してみてください。"],
    [/^There is more than one character in this file/, "このファイルには、キャラクターが2体以上入っています。このページで確認できるのは1体ずつです。1体ずつ書き出して、ここにドロップしてください。"],
    [/^This character is lying down, tilted or upside down/, "キャラクターが横になっているか、傾いているか、上下が逆になっています。VRoid Studioから書き出したときのように、まっすぐ立った状態にして書き出し直し、新しいファイルをここにドロップしてください。"],
    [/^Something in this file lies far away from the character(?: \(the part is called "([^]*)"\))?, so/, (naam) => `キャラクターから遠く離れた位置に、何かがあります${naam ? `（パーツ名：「${naam}」）` : ""}。このままでは正しく確認できません。取り除いて書き出し直し、新しいファイルをここにドロップしてください。`],
    [/^This character has a 3ds Max Biped skeleton/, "このキャラクターには、3ds MaxのBipedのスケルトンが使われています。現在販売中の Click Joints Pro 1.2.34 は、まだBipedにうまく対応していません。胸のあたりで切れてしまったり、関節が1つも入らなかったりすることがあります。そのため、ここでは予測を表示しません。"],
    [/^This model is completely flat/, "このモデルは完全に平らなので、確認できるところがありません。"],
    [/^This model is very wide or deep for its height/, "このモデルは、高さに対して幅か奥行きが大きすぎて、このページでは扱えません。背景や大きな武器、大きな翼のない、立っているキャラクター1体でお試しください。"],
  ];
  window.JOINT_CHECK_TEXT = {
    werker: "/click-joints/joint-check/werker.js",
    wacht: "通常は30秒以内に終わります。パソコンの処理が重いときは、もう少しかかります。",
    bezig: "キャラクターを確認しています。",
    teller: (s) => `キャラクターを確認しています… ${s}秒。`,
    kapot: KAPOT,
    halverwege: "確認が途中で止まりました。このブラウザには、モデルが重すぎるのかもしれません。",
    soort: "ボーンが入った .vrm か .glb ファイルを選んでください。",
    groot: "ファイルが150 MBを超えています。テクスチャを小さくして、もう一度書き出してください。",
    lang: "この端末では時間がかかりすぎるため、確認を中止しました。もっと速いパソコンで試すか、ポリゴン数を減らして書き出してください。",
    open: "ブラウザでこのファイルを開けませんでした。",
    veel: "このキャラクターはポリゴン数（三角形）が50万を超えていて、このページでは扱えません。ポリゴン数を減らして、もう一度書き出してください。",
    geenbot: "このファイルのボーン名から、肩・ひじ・股関節・ひざ・首を見つけられませんでした。このままでは、Pro でも関節は入りません。スケルトン（ボーン）は入っていますか？",
    melding: (fout) => {
      for (const [begin, zin] of MELDING) { const m = begin.exec(fout); if (m) return typeof zin === "string" ? zin : zin(m[1]); }
      return KAPOT;
    },
    titel: (kant, soort, beide) => (soort === "NECK" ? "" : beide ? "両" : kant === "L" ? "左" : "右") + NAAM[soort],
    wel: "：入りそう",
    niet: "：スキップされそう",
    centimeter: "センチメートル",
    kop: (n) => n ? `Pro で関節が入りそうなのは、9か所中${n}か所` : "このキャラクターでは、Pro で関節が入りそうなところがありません",
    vanaf: (cm) => `高さを約${cm} cm以上にすると、入るかもしれません。`,
    kort: "この高さでは、太ももが短すぎます。",
    dun: "この高さでは、関節を入れるには細すぎます。",
    bot: "Pro が認識できる名前のボーンが、ここにありません。",
    leeg: "ここでは、ボーンが体の外側にあります。",
    benen: "ここでは両脚がつながっています。脚どうしがくっついているか、ズボン・コート・長いスカートでつながっているため、Pro は片脚だけを切り離せません。",
    haar: "ここでは、髪か襟で頭と体がつながっています。",
    vast: "ここでは、髪か服でこのパーツと体がつながっています。",
    romp: "肩の近くでは、腕が体や髪、広い袖とつながっています。そのため、ボールジョイントをきれいに入れられる場所がありません。",
  };
})();
