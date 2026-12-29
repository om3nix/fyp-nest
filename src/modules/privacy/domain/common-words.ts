import type { DetectedSpan } from './spans';

/**
 * Everyday words the name detector mistakes for names.
 *
 * The NER models are trained on English. Urdu and Hindi written in Latin
 * letters looks to them like a run of unfamiliar proper nouns, so "jawab nikal
 * k mujhe email krdo" ("find the answer and email me") is detected as a person
 * and masked, and a request loses its meaning. A chat answer survives that; an
 * instruction that is to be *built* does not.
 *
 * Only words in this list are ever released. Anything else inside the same
 * detection stays masked: "ahmed raza ko" becomes "[PERSON_1] ko".
 */
const COMMON_WORDS: ReadonlySet<string> = new Set(
  `
  a aa aai aaj aap aapka aapke aapki aapko aata aate aati aaya aaye ab abhi acha achha achi agar agr ai aik ajaye
  aj ak alag alg and andar ap apka apke apki apko apna apne apni at ata ate ati aur aya aye ayi aye ayein
  baad bad bahar baki bana banaa banai banana banao banaye banaen banda bande bane banega bante banti banwao bar
  bara bare bari bas batao bata bataye batana batain bataein bhai bhaijo bhej bhejde bhejdo bhejna bhejo bhejwao bhejein
  bhi bht bohat bohot boht btao bta bro bura but by
  cahiye chahiye chahta chahte chahye chaiye chal chalao chale chalo chalta check chez cheez cheezain cheezein choro
  chota chote choti
  dain dal daldo dalo dalna de deta dete deti dede dedo dega degi dein dekh dekhao dekhe dekhna dekho den dena
  dhoond dhoondo dhundo do dobara doc document dono dosra dosre dosri dosry du dun dusra dusre dusri
  ek email emails file fir flow for form
  galat gaya gaye gayi gi ga ge
  ha hai hain hal ham hamara hamare hamari hamen hamko har hata hatao hatado he hein hen hi ho hoga hoge hogi hogaya hoja
  hojaye hojaie hon hona hone honi hota hote hoti hua hue hui hum humara humare humari humein hun hoon hy
  ia idhar idhr in inka inke inki inko ins inse invoice is isai ise isi iska iske iski isko isliye isme ismein ispe isse
  itna itne itni
  jab jaaye jahan jaie jaldi jana jane jao jata jate jati jawab jawb jaye jayega jayen jayein jb je jese jaise jaisa jaisi
  jesa jin jinka jis jiska jiske jiski jisko jisme jisne jisse jo jodo jor joro joki jonsa jonsi jonse jub
  k ka kab kabhi kaam kaha kahan kahe kahein kaho kal kam kar karain karaye karde kardein kardena kardo kare karega
  karegi karein karen karke karle karlo karna karne karni karo karta karte karti karwao kaun kay ke keh kehta khabar khali
  khatam khud khulasa khulasah ki kia kis kisi kiska kiske kiski kisko kitna kitne kitni kiya kiye ko koi kon konsa
  konsi kr krd krde krdo krdein kren krke krlo krna krne kro krta krte krti kuch kush kuchh kya kyu kyun
  la lagao lagado laga lage lagana lagta lao le lein lekin lelo lena lene leta lete leti likh likhe likho likhna likhkar liye lo
  mail main mail maloom manga mango mangwao mangwa manzoor manzoori masla masle me mein mera mere meri mjh mjhe mil mila
  mile mili milta mujh mujhe mujhko
  na nahi nahin nai naya naye nayi ne neeche nhi nikaal nikal nikalke nikalo niche
  office ok on or order
  pahle paisa paise par parh parhe parhein parhkar parhna parho pas pass pata pe pehla pehle pehly per phir phr poora
  poori pura pure puri puch pucho poocho poochta puchta puchna puche pooche
  rakho rakh rakhna rahe raha rahi reh rehta report request rok roko
  sab saari saare saara sabko sahi sai sakta sakte sakti samajh samjho samjhao sara sare sari sath saath sawal sawalat se
  seedha set sey shamil shuru sirf so soch step sunao
  tab tak tha the thi theek thik thora thori to tou tum tumhe tumhara tumhari turant
  un unka unke unki unko us usai use usi uska uske uski usko usme usmein uspe usse ussay uper upar urdu
  waala waale waali wala wale wali wahan wajah wapis wapas warna waqt with wo woh workflow workspace
  ya yaha yahan yani yar yaar ye yeh yehi yehe
  zaroor zaroori zaroorat zero zyada ziada zyda
  agent approval approve assign automatic automatically answer category complaint condition create customer data department
  details draft find from generate issue jira list manager message my new number output policy process question read reply
  result review salary save send slack sort start status summary support task team text ticket tickets title tool
  update urgent user write
  `
    .split(/\s+/)
    .filter(Boolean),
);

/** Department and format names people write in capitals. */
const COMMON_ACRONYMS: ReadonlySet<string> = new Set(
  'AI API CEO CRM CSV CV FAQ HOD HR ID IT KB PDF PO QA SLA SMS URL'.split(' '),
);

const WORD = /[\p{L}\p{M}\p{N}'’]+/gu;

/**
 * Office things the detector takes for companies at the start of a title
 * ("Laptop not turning on"). Nobody is called any of these, in any case.
 */
const OFFICE_NOUNS: ReadonlySet<string> = new Set(
  `
  laptop computer desktop pc printer scanner monitor keyboard mouse screen charger battery projector wifi internet
  network server software hardware password login email ticket vpn meeting client leave leaves salary payroll payslip
  policy department provided issue request
  `
    .split(/\s+/)
    .filter(Boolean),
);

export const isOfficeNoun = (word: string) => OFFICE_NOUNS.has(word.toLowerCase());

/** Only as written in passing: "Sahi" with a capital may well be someone. */
const isCommonWord = (word: string) => COMMON_WORDS.has(word) || COMMON_ACRONYMS.has(word);

/**
 * Narrows the name detector's findings to the words that could be names.
 * Findings from validated patterns and deny-lists are returned untouched.
 */
export function withoutCommonWords(
  text: string,
  spans: readonly DetectedSpan[],
  isCommon: (word: string) => boolean = isCommonWord,
): DetectedSpan[] {
  return spans.flatMap((span) => {
    if (span.source !== 'ner') return [span];
    const kept: DetectedSpan[] = [];
    let open: DetectedSpan | null = null;
    let released = false;
    for (const match of text.slice(span.start, span.end).matchAll(WORD)) {
      const start = span.start + match.index;
      const end = start + match[0].length;
      if (isCommon(match[0])) {
        released = true;
        open = null;
      } else if (open) {
        open.end = end;
      } else {
        open = { ...span, start, end };
        kept.push(open);
      }
    }
    return released ? kept : [span];
  });
}
