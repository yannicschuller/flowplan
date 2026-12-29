// Meeting languages (#778): every language of MEETING_LANGUAGES has every
// label and a prompt name; the transcript's language is detected without
// folding close languages into each other (es into pt, it into es, nl into
// de, cs into pl …); a workspace's meeting languages restrict the
// detection or, with exactly one, replace it.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MEETING_LANGUAGES,
  MEETING_LANGUAGE_NAMES,
  MEETING_TEXT,
  detectMeetingLanguage,
  meetingLanguageSchema,
  meetingPrompt,
  pickMeetingLanguage,
  type MeetingLanguage,
} from "../lib/meeting-core";

// A few sentences of a meeting in each language, as a recogniser writes them.
const SAMPLES: Record<MeetingLanguage, string[]> = {
  de: [
    "Wir haben das Budget für das nächste Quartal besprochen und Anna kümmert sich um die Präsentation für den Kunden.",
    "Ich glaube, dass wir die Frist nicht halten können, wenn das Team bis Freitag keine Rückmeldung bekommt.",
  ],
  en: [
    "We talked about the budget for the next quarter and Anna will take care of the presentation for the customer.",
    "I think that we can't meet the deadline if the team does not get an answer by Friday.",
  ],
  fr: [
    "Nous avons parlé du budget pour le prochain trimestre et Anna s'occupe de la présentation pour le client.",
    "Je pense que nous ne pouvons pas tenir le délai si l'équipe n'a pas de réponse avant vendredi.",
  ],
  pl: [
    "Omówiliśmy budżet na następny kwartał, a Anna zajmie się prezentacją dla klienta.",
    "Myślę, że nie zdążymy w terminie, jeśli zespół nie dostanie odpowiedzi do piątku, więc trzeba to szybko ustalić.",
  ],
  pt: [
    "Nós falamos sobre o orçamento do próximo trimestre e a Ana vai cuidar da apresentação para o cliente.",
    "Eu acho que não vamos cumprir o prazo se a equipe não tiver uma resposta até sexta-feira, então isso é muito importante.",
  ],
  zh: ["我们讨论了下一季度的预算，安娜负责为客户准备演示文稿。", "我认为如果团队在周五之前得不到答复，我们就无法按时完成。"],
  ru: [
    "Мы обсудили бюджет на следующий квартал, и Анна займётся презентацией для клиента.",
    "Я думаю, что мы не успеем к сроку, если команда не получит ответ до пятницы.",
  ],
  es: [
    "Hemos hablado del presupuesto para el próximo trimestre y Ana se encarga de la presentación para el cliente.",
    "Yo creo que no vamos a cumplir el plazo si el equipo no tiene una respuesta antes del viernes, así que es muy importante.",
  ],
  it: [
    "Abbiamo parlato del budget per il prossimo trimestre e Anna si occupa della presentazione per il cliente.",
    "Io penso che non riusciamo a rispettare la scadenza se il team non riceve una risposta entro venerdì.",
  ],
  nl: [
    "We hebben het budget voor het volgende kwartaal besproken en Anna zorgt voor de presentatie voor de klant.",
    "Ik denk dat we de deadline niet halen als het team voor vrijdag geen antwoord krijgt.",
  ],
  cs: [
    "Probrali jsme rozpočet na příští čtvrtletí a Anna se postará o prezentaci pro zákazníka.",
    "Myslím, že termín nestihneme, když tým do pátku nedostane odpověď, takže je to důležité.",
  ],
  tr: [
    "Gelecek çeyreğin bütçesini konuştuk ve Anna müşteri için sunumu hazırlayacak.",
    "Bence ekip cuma gününe kadar bir cevap alamazsa son tarihi yetiştiremeyiz, bu yüzden bu çok önemli.",
  ],
  ja: ["来四半期の予算について話し合い、アンナが顧客向けのプレゼンテーションを担当します。", "金曜日までにチームが回答を得られなければ、締め切りに間に合わないと思います。"],
  hi: [
    "हमने अगली तिमाही के बजट पर चर्चा की और अन्ना ग्राहक के लिए प्रस्तुति तैयार करेंगी।",
    "मुझे लगता है कि अगर टीम को शुक्रवार तक जवाब नहीं मिला तो हम समय सीमा पूरी नहीं कर पाएँगे।",
  ],
  ko: ["다음 분기 예산을 논의했고, 안나가 고객 발표 자료를 준비하기로 했습니다.", "금요일까지 팀이 답변을 받지 못하면 마감일을 지키기 어려울 것 같습니다."],
};

test("every meeting language has every label, a name and a prompt name", () => {
  const keys = Object.keys(MEETING_TEXT.de).sort();
  assert.deepEqual(Object.keys(MEETING_TEXT).sort(), [...MEETING_LANGUAGES].sort());
  for (const language of MEETING_LANGUAGES) {
    assert.deepEqual(Object.keys(MEETING_TEXT[language]).sort(), keys, language);
    for (const key of keys) assert.ok(MEETING_TEXT[language][key as keyof (typeof MEETING_TEXT)["de"]].trim(), `${language}.${key}`);
    assert.ok(MEETING_LANGUAGE_NAMES[language], language);
    const prompt = meetingPrompt({ segments: [], agenda: "", title: "", date: "", attendees: [], language, instructions: "", today: "2026-11-30" });
    assert.match(String(prompt.system), /Write in [A-Z][a-z]+/, language);
    assert.doesNotMatch(String(prompt.system), /Write in undefined/, language);
  }
  assert.deepEqual(MEETING_TEXT.es.decisions, "Decisiones");
  assert.deepEqual([MEETING_TEXT.es.summary, MEETING_TEXT.es.actions, MEETING_TEXT.es.questions], ["Resumen", "Acciones", "Preguntas abiertas"]);
  assert.deepEqual([MEETING_TEXT.hi.summary, MEETING_TEXT.hi.decisions, MEETING_TEXT.hi.questions], ["सारांश", "निर्णय", "खुले प्रश्न"]);
  assert.deepEqual([MEETING_TEXT.ja.summary, MEETING_TEXT.ja.decisions, MEETING_TEXT.ja.actions, MEETING_TEXT.ja.questions], ["要約", "決定事項", "アクションアイテム", "未解決の質問"]);
  // The API enums are this list.
  for (const language of ["es", "it", "nl", "cs", "tr", "ja", "hi", "ko"]) assert.equal(meetingLanguageSchema.parse(language), language);
  assert.throws(() => meetingLanguageSchema.parse("xx"));
});

test("each language is detected from a short transcript", () => {
  for (const language of MEETING_LANGUAGES)
    for (const sample of SAMPLES[language]) {
      assert.equal(detectMeetingLanguage(sample), language, `${language}: ${sample}`);
      // Whatever the other languages of the workspace are.
      assert.equal(detectMeetingLanguage(sample, [language, "pt", "de"].filter((l, i, a) => a.indexOf(l) === i) as MeetingLanguage[]), language, sample);
    }
  // The whole meeting at once, too.
  for (const language of MEETING_LANGUAGES) assert.equal(detectMeetingLanguage(SAMPLES[language].join(" ")), language, language);
});

test("close languages do not fold into each other", () => {
  // The report of #778: Spanish was summarised in Portuguese.
  const spanish = SAMPLES.es.join(" ");
  assert.equal(detectMeetingLanguage(spanish), "es");
  assert.equal(detectMeetingLanguage(spanish, ["pt", "es"]), "es");
  assert.equal(detectMeetingLanguage(SAMPLES.it.join(" "), ["es", "pt", "it"]), "it");
  assert.equal(detectMeetingLanguage(SAMPLES.nl.join(" "), ["de", "en", "nl"]), "nl");
  assert.equal(detectMeetingLanguage(SAMPLES.cs.join(" "), ["pl", "cs"]), "cs");
  assert.equal(detectMeetingLanguage(SAMPLES.pl.join(" "), ["pl", "cs"]), "pl");
  assert.equal(detectMeetingLanguage(SAMPLES.ja.join(""), ["zh", "ja"]), "ja");
  assert.equal(detectMeetingLanguage(SAMPLES.zh.join(""), ["zh", "ja"]), "zh");
  // Too short or not clear: no guess.
  assert.equal(detectMeetingLanguage("okay"), null);
  assert.equal(detectMeetingLanguage(""), null);
  // Marathi (with its ळ) is not Hindi; Hindi only when it is among them.
  assert.equal(detectMeetingLanguage("आम्ही पुढच्या तिमाहीच्या बजेटवर चर्चा केली आणि सगळी कामं वेळेत पूर्ण होतील असं ठरलं."), null);
  assert.equal(detectMeetingLanguage(SAMPLES.hi.join(" "), ["es", "en"]), null);
  // Ukrainian is not Russian.
  assert.equal(detectMeetingLanguage("Ми обговорили бюджет на наступний квартал, і Анна підготує презентацію для клієнта."), null);
});

test("the workspace's meeting languages restrict the detection", () => {
  const spanish = SAMPLES.es.join(" ");
  // A language that is not among them is never picked.
  assert.equal(detectMeetingLanguage(spanish, ["fr", "en"]), null);
  assert.equal(detectMeetingLanguage(SAMPLES.ru.join(" "), ["es", "fr", "en"]), null);
  assert.equal(detectMeetingLanguage(SAMPLES.zh.join(""), ["es", "en"]), null);
  // Empty: today's behaviour (all languages), else the block's language.
  assert.equal(pickMeetingLanguage(spanish, { fallback: "de" }), "es");
  assert.equal(pickMeetingLanguage(spanish, { fallback: "de", allowed: [] }), "es");
  assert.equal(pickMeetingLanguage("okay", { fallback: "fr" }), "fr");
  // Several: detection among them; unclear → the fallback when it is one of them, else the first.
  assert.equal(pickMeetingLanguage(spanish, { fallback: "en", allowed: ["es", "fr", "en"] }), "es");
  assert.equal(pickMeetingLanguage(SAMPLES.fr.join(" "), { fallback: "en", allowed: ["es", "fr", "en"] }), "fr");
  assert.equal(pickMeetingLanguage(SAMPLES.pt.join(" "), { fallback: "en", allowed: ["es", "fr", "en"] }), "en");
  assert.equal(pickMeetingLanguage(SAMPLES.pt.join(" "), { fallback: "de", allowed: ["es", "fr", "en"] }), "es");
  // Exactly one: always that one, no detection.
  for (const sample of [SAMPLES.pt.join(" "), SAMPLES.de.join(" "), SAMPLES.ja.join(""), ""]) assert.equal(pickMeetingLanguage(sample, { fallback: "de", allowed: ["es"] }), "es");
});
