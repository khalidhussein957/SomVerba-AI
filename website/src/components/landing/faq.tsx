"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { SectionTitle } from "@/components/landing/section-title";

const faqs: [string, string][] = [
  [
    "What is SomVerba AI?",
    "SomVerba is an intelligent writing workspace that helps you improve, develop, and research your writing.",
  ],
  [
    "Can I start for free?",
    "Yes. Begin with the essential writing tools and upgrade when you need more advanced assistance.",
  ],
  [
    "Does it support academic writing?",
    "Yes. SomVerba is designed for essays, research papers, thesis sections, sources, and citations.",
  ],
  [
    "Will SomVerba change my writing style?",
    "No. Suggestions are designed to support your voice. You decide what to accept, reject, or rewrite.",
  ],
  [
    "Where can I use it?",
    "Start in the web app. Browser extension support will bring SomVerba to the places where you already write online.",
  ],
];

export function LandingFaq() {
  const [openFaq, setOpenFaq] = useState<number | null>(null);

  return (
    <section id="faq" className="bg-card px-5 py-24 sm:px-8 lg:py-32">
      <div className="mx-auto max-w-3xl">
        <SectionTitle
          centered
          eyebrow="FAQ"
          title="Clear answers before you begin."
          description="Everything you need to know about getting started with SomVerba."
        />
        <div className="mt-10 divide-y divide-border">
          {faqs.map(([question, answer], index) => (
            <div key={question} className="py-5">
              <button
                className="flex w-full items-center justify-between text-left font-semibold"
                onClick={() => setOpenFaq(openFaq === index ? null : index)}
              >
                {question}
                <ChevronDown
                  className={`size-4 text-muted-foreground transition ${openFaq === index ? "rotate-180" : ""}`}
                />
              </button>
              {openFaq === index && (
                <p className="pt-4 text-sm leading-6 text-muted-foreground">
                  {answer}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
