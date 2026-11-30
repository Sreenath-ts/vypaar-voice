import { useState } from "react";
import type { Lang } from "../api";

// The teaching guide. Each command has its own phrase as the header, and an example of what to say as
// the description. Each language is written in that language: English in English, Malayalam in Malayalam
// script, Hindi in Hindi (Devanagari). Nothing is translated word for word from English.
// The Hindi and Malayalam wording is a first draft and needs a native-speaker review.

type Command = { header: string; say: string };

type Text = {
  title: string;
  confirm: string;
  commandsTitle: string;
  commands: Command[];
  tipsTitle: string;
  tips: string[];
};

const TEXT: Record<Lang, Text> = {
  en: {
    title: "How to use",
    confirm: "Say OK to save. Say cancel to stop without saving. Say help to hear the commands again.",
    commandsTitle: "What to say",
    commands: [
      {
        header: "Show stock",
        say: "Ask anything about your stock. For example: \"What is in stock?\", \"What is running low?\", \"How many biscuits?\", \"Price of oil\", \"What was added today?\", \"Whole list\".",
      },
      {
        header: "Let's add new product",
        say: "Say the name, the quantity and the price. For example: \"Sunflower oil 1 litre, 5 pieces, 150 rupees each\". Then say OK.",
      },
      {
        header: "Let's update a product",
        say: "Change the price or the stock. For example: \"Biscuit price 12\" or \"Biscuit stock 5 packets\". Then say OK.",
      },
      {
        header: "New bill, take note",
        say: "Say the items. For example: \"Biscuit 2, sunflower oil 1\". Then say done to hear the bill, and OK to save.",
      },
      {
        header: "Let's check sales",
        say: "Ask in your own words. For example: \"Today's sales\", \"How much did we sell yesterday?\", \"This week\", \"Last month\", \"Biscuit sales this week\", \"Sales from 1/11 to 10/11\", \"Best seller this month\".",
      },
      {
        header: "Remind me",
        say: "For example: \"Remind me tomorrow at 10 am to buy biscuits\". Then say OK.",
      },
    ],
    tipsTitle: "Quantities and prices",
    tips: [
      "Always say the unit: kg, litre, piece, packet or box.",
      "Prices are in rupees for one unit, for example \"50 each\".",
    ],
  },
  hi: {
    title: "ऐसे इस्तेमाल करें",
    confirm: "सेव करने के लिए OK बोलें। बिना सेव किए रोकने के लिए cancel बोलें। फिर से सुनने के लिए help बोलें।",
    commandsTitle: "क्या बोलें",
    commands: [
      {
        header: "स्टॉक दिखाओ",
        say: "स्टॉक के बारे में कुछ भी पूछ सकते हैं। जैसे: \"स्टॉक में क्या है?\", \"क्या कम हो रहा है?\", \"बिस्किट कितने पैकेट हैं?\", \"सनफ्लावर ऑयल का दाम?\", \"आज क्या जोड़ा?\", \"पूरी लिस्ट\"।",
      },
      {
        header: "नया प्रोडक्ट जोड़ो",
        say: "नाम, मात्रा और दाम बताइए। जैसे: \"सनफ्लावर ऑयल 1 लीटर, 5 पीस, 150 रुपये हर एक\"। फिर OK बोलें।",
      },
      {
        header: "प्रोडक्ट अपडेट करो",
        say: "दाम या स्टॉक बदलें। जैसे: \"बिस्किट का दाम 12\" या \"बिस्किट स्टॉक 5 पैकेट\"। फिर OK बोलें।",
      },
      {
        header: "नया बिल लिखो",
        say: "सामान बताइए। जैसे: \"बिस्किट 2, सनफ्लावर ऑयल 1\"। फिर हो गया बोलकर बिल सुनें, और OK बोलकर सेव करें।",
      },
      {
        header: "सेल्स दिखाओ",
        say: "किसी भी तरह पूछ सकते हैं। जैसे: \"आज की सेल्स\", \"कल कितनी बिक्री हुई?\", \"इस हफ्ते\", \"पिछले महीने\", \"बिस्किट इस हफ्ते कितना बिका?\", \"1/11 से 10/11 तक\", \"इस महीने सबसे ज़्यादा बिका\"।",
      },
      {
        header: "याद दिलाना",
        say: "जैसे: \"कल सुबह 10 बजे बिस्किट लाने की याद दिलाना\"। फिर OK बोलें।",
      },
    ],
    tipsTitle: "मात्रा और दाम",
    tips: [
      "हमेशा unit बोलें: kg, litre, piece, packet या box।",
      "दाम रुपये में, एक unit का, जैसे \"50 each\"।",
    ],
  },
  ml: {
    title: "എങ്ങനെ ഉപയോഗിക്കാം",
    confirm: "സേവ് ചെയ്യാൻ OK പറയൂ. സേവ് ചെയ്യാതെ നിർത്താൻ cancel പറയൂ. വീണ്ടും കേൾക്കാൻ help പറയൂ.",
    commandsTitle: "എന്ത് പറയണം",
    commands: [
      {
        header: "സ്റ്റോക്ക് നോക്കാം",
        say: "സ്റ്റോക്കിനെക്കുറിച്ച് എന്തും ചോദിക്കാം. ഉദാഹരണം: \"സ്റ്റോക്കിൽ എന്തൊക്കെയുണ്ട്?\", \"ഏതൊക്കെ കുറഞ്ഞു?\", \"ബിസ്ക്കറ്റ് എത്ര പാക്കറ്റ് ഉണ്ട്?\", \"സൺഫ്ലവർ ഓയിലിന്റെ വില എത്രയാണ്?\", \"ഇന്ന് എന്തൊക്കെ ചേർത്തു?\", \"മുഴുവൻ ലിസ്റ്റ്\".",
      },
      {
        header: "പുതിയ പ്രോഡക്റ്റ് ചേർക്കൂ",
        say: "പേര്, അളവ്, വില പറയൂ. ഉദാഹരണം: \"സൺഫ്ലവർ ഓയിൽ 1 ലിറ്റർ 5 പീസ്, ഒന്നിന് 150 രൂപ\". പിന്നെ OK പറയൂ.",
      },
      {
        header: "പ്രോഡക്റ്റ് മാറ്റൂ",
        say: "വിലയോ സ്റ്റോക്കോ മാറ്റാം. ഉദാഹരണം: \"ബിസ്ക്കറ്റ് വില 12\" അല്ലെങ്കിൽ \"ബിസ്ക്കറ്റ് സ്റ്റോക്ക് 5 പാക്കറ്റ്\". പിന്നെ OK പറയൂ.",
      },
      {
        header: "പുതിയ ബിൽ എടുക്കൂ",
        say: "സാധനങ്ങൾ പറയൂ. ഉദാഹരണം: \"ബിസ്ക്കറ്റ് 2, സൺഫ്ലവർ ഓയിൽ 1\". പിന്നെ ഡൺ പറഞ്ഞ് ബിൽ കേൾക്കൂ, OK പറഞ്ഞ് സേവ് ചെയ്യൂ.",
      },
      {
        header: "സെയിൽസ് നോക്കൂ",
        say: "ഏതു രീതിയിലും ചോദിക്കാം. ഉദാഹരണം: \"ഇന്നത്തെ സെയിൽസ്\", \"ഇന്നലെ എത്ര വിറ്റു?\", \"ഈ ആഴ്ച\", \"കഴിഞ്ഞ മാസം\", \"ബിസ്ക്കറ്റ് ഈ ആഴ്ച എത്ര വിറ്റു?\", \"1/11 മുതൽ 10/11 വരെ\", \"ഈ മാസം ഏറ്റവും കൂടുതൽ വിറ്റത്\".",
      },
      {
        header: "ഓർമ്മിപ്പിക്കൂ",
        say: "ഉദാഹരണം: \"നാളെ 10 മണിക്ക് ബിസ്ക്കറ്റ് വാങ്ങാൻ ഓർമ്മിപ്പിക്കൂ\". പിന്നെ OK പറയൂ.",
      },
    ],
    tipsTitle: "അളവും വിലയും",
    tips: [
      "എപ്പോഴും unit പറയൂ: kg, litre, piece, packet അല്ലെങ്കിൽ box.",
      "വില രൂപയിൽ, ഒരു unit-ന്, ഉദാഹരണം \"50 each\".",
    ],
  },
};

const LANGUAGE_NAMES: Record<Lang, string> = { en: "English", ml: "മലയാളം", hi: "हिन्दी" };

/** The OK and cancel rule, shown first in the guide and on the setup screen. */
export function ConfirmRule({ language }: { language: Lang }) {
  return (
    <p className="neon-card p-3 text-sm font-semibold text-[var(--neon-cyan)]">{TEXT[language].confirm}</p>
  );
}

/** Commands and tips, in the one language chosen. */
export function GuideContent({ language }: { language: Lang }) {
  const t = TEXT[language];
  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h3 className="text-xs uppercase tracking-[0.2em] text-[var(--neon-cyan)]">{t.commandsTitle}</h3>
        {t.commands.map((c) => (
          <div key={c.header} className="neon-card p-3 text-sm">
            <p className="font-semibold text-[var(--neon-magenta)]">{c.header}</p>
            <p className="mt-1 text-gray-300">{c.say}</p>
          </div>
        ))}
      </section>
      <section className="space-y-2">
        <h3 className="text-xs uppercase tracking-[0.2em] text-[var(--neon-cyan)]">{t.tipsTitle}</h3>
        <ul className="list-disc space-y-1 pl-5 text-sm text-gray-200">
          {t.tips.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** The guide button on the left of the home header. It only toggles the panel: it never covers the orb. */
export function GuideButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} className="neon-button px-3 text-xs">
      Guide
    </button>
  );
}

/**
 * The guide slides in from the left as a panel laid over the page. It takes no room in the layout,
 * so the orb never moves. There is no backdrop, so the rest of the screen stays usable (the wake
 * word and the mic keep working while it is open). Close returns the panel to the header button.
 * Two toggles (English, മലയാളം, हिन्दी) show the guide in that language; it starts in the shop's language.
 */
export function GuidePanel({ language, onClose }: { language: Lang; onClose: () => void }) {
  const [shown, setShown] = useState<Lang>(language);
  const languages: Lang[] = ["en", "ml", "hi"];
  return (
    <aside
      className="fixed inset-y-0 left-0 z-40 flex w-[min(20rem,72vw)] flex-col gap-4 overflow-y-auto border-r border-[var(--neon-cyan)]/50 bg-[var(--panel)] p-4 shadow-[0_0_30px_var(--neon-cyan)]"
      aria-label={TEXT[shown].title}
    >
      <div className="flex items-center justify-between">
        <h2 className="neon-title text-sm">{TEXT[shown].title}</h2>
        <button type="button" onClick={onClose} className="neon-button px-3 text-xs">
          Close
        </button>
      </div>
      <div role="group" aria-label="Guide language" className="flex gap-2">
        {languages.map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={shown === l}
            onClick={() => setShown(l)}
            className={`neon-button flex-1 px-2 text-xs ${shown === l ? "shadow-[0_0_12px_var(--neon-cyan)]" : "opacity-60"}`}
          >
            {LANGUAGE_NAMES[l]}
          </button>
        ))}
      </div>
      <ConfirmRule language={shown} />
      <GuideContent language={shown} />
    </aside>
  );
}

/** Used by the home screen: the button and its panel together, with its own open state. */
export function useGuide() {
  const [open, setOpen] = useState(false);
  return { open, toggle: () => setOpen((v) => !v), close: () => setOpen(false) };
}
