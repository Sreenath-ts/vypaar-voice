import { useState } from "react";
import type { Lang } from "../api";

// The teaching guide, in the shopkeeper's own language only. The OK and cancel rule is always shown
// first, because it is the one rule every shopkeeper needs. The examples come after it.
// Hindi and Malayalam wording is a first draft and needs a native-speaker review.

type Text = {
  title: string;
  confirm: string;
  commandsTitle: string;
  commands: { title: string; say: string }[];
  tipsTitle: string;
  tips: string[];
};

const TEXT: Record<Lang, Text> = {
  en: {
    title: "How to use",
    confirm: "Say OK to save. Say cancel to stop without saving. Say help to hear the commands again.",
    commandsTitle: "What to say",
    commands: [
      { title: "Check stock", say: "\"Show stock\", \"What is running low\", \"Price of oil\", \"Products added today\"" },
      { title: "New bill", say: "\"New bill, take note\"" },
      { title: "Add a product", say: "\"Let's add new product\"" },
      { title: "Change a product", say: "\"Let's update a product\"" },
      { title: "Sales", say: "\"Let's check sales\"" },
      { title: "Reminder", say: "\"Remind me\"" },
    ],
    tipsTitle: "Quantities and prices",
    tips: [
      "Always say the unit: kg, litre, piece, packet or box.",
      "Prices are in rupees for one unit, for example \"50 each\".",
    ],
  },
  hi: {
    title: "Kaise use karein",
    confirm: "Save karne ke liye OK bolein. Bina save kiye rokne ke liye cancel bolein. Phir se sunne ke liye help bolein.",
    commandsTitle: "Kya bolein",
    commands: [
      { title: "Stock dekhein", say: "\"Stock dikhao\", \"Stock kam hai\", \"Oil ka daam\", \"Aaj kya joda\"" },
      { title: "Naya bill", say: "\"Naya bill likho\"" },
      { title: "Naya product", say: "\"Naya product jodo\"" },
      { title: "Product badalna", say: "\"Product update karo\"" },
      { title: "Bikri", say: "\"Sales dikhao\"" },
      { title: "Yaad dilana", say: "\"Yaad dilana\"" },
    ],
    tipsTitle: "Matra aur daam",
    tips: [
      "Hamesha unit bolein: kg, litre, piece, packet ya box.",
      "Daam rupaye mein, ek unit ka, jaise \"50 each\".",
    ],
  },
  ml: {
    title: "Engane upayogikkam",
    confirm: "Save cheyyan OK parayu. Save cheyyathe nirthan cancel parayu. Veendum kelkkan help parayu.",
    commandsTitle: "Enthu parayanam",
    commands: [
      { title: "Stock nokkan", say: "\"Stock nokkam\", \"Kuranja stock\", \"Oil vila\", \"Innu enthu cherthu\"" },
      { title: "Puthiya bill", say: "\"Puthiya bill edukku\"" },
      { title: "Puthiya product", say: "\"Puthiya product cherkkam\"" },
      { title: "Product maattaan", say: "\"Product maattam\"" },
      { title: "Sales", say: "\"Sales nokkam\"" },
      { title: "Ormippikkal", say: "\"Ormippikku\"" },
    ],
    tipsTitle: "Alavum vilayum",
    tips: [
      "Enthum unit parayu: kg, litre, piece, packet allenkil box.",
      "Vila rupayil, oru unit-inu, udaharanam \"50 each\".",
    ],
  },
};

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
          <div key={c.title} className="neon-card p-3 text-sm">
            <p className="font-semibold">{c.title}</p>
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
 */
export function GuidePanel({ language, onClose }: { language: Lang; onClose: () => void }) {
  return (
    <aside
      className="fixed inset-y-0 left-0 z-40 flex w-[min(20rem,72vw)] flex-col gap-4 overflow-y-auto border-r border-[var(--neon-cyan)]/50 bg-[var(--panel)] p-4 shadow-[0_0_30px_var(--neon-cyan)]"
      aria-label={TEXT[language].title}
    >
      <div className="flex items-center justify-between">
        <h2 className="neon-title text-sm">{TEXT[language].title}</h2>
        <button type="button" onClick={onClose} className="neon-button px-3 text-xs">
          Close
        </button>
      </div>
      <ConfirmRule language={language} />
      <GuideContent language={language} />
    </aside>
  );
}

/** Used by the home screen: the button and its panel together, with its own open state. */
export function useGuide() {
  const [open, setOpen] = useState(false);
  return { open, toggle: () => setOpen((v) => !v), close: () => setOpen(false) };
}
