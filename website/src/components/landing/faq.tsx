import {Link} from "@/i18n/navigation";
import {useUiText} from "@/i18n/use-ui-text";
export function LandingFaq() {
  const ui = useUiText();

  const questions = [
    [
      "How is the workspace different from an AI conversation?",
      "The assistant is one part of SomVerba. You also have documents, a research library, grammar suggestions, citation tools, and shared review. Use these together as you develop your work.",
    ],
    [
      "What can SomVerba help me write?",
      "Research proposals, academic papers, thesis chapters, and defence books. You can also ask for help improving the wording or structure of a draft.",
    ],
    [
      "What happens when I press Continue?",
      "Your text is saved in this browser tab, then you sign in or create an account. Choose a paid plan for AI access. Start a new assistant conversation to pick up your text and send it when you are ready.",
    ],
    [
      "How do AI allowances and credits work?",
      "Each paid plan includes a monthly number of AI actions. When that allowance runs out, you can use prepaid credits. Credits are charged per action and tier, not per token.",
    ],
    [
      "Can I use my own research?",
      "Yes. Upload text-based PDF or DOCX reports and save sources to your library. Review the original sources and any AI suggestions before including them in your work.",
    ],
    [
      "Which citation styles can I use?",
      "APA, MLA, Chicago, and IEEE. Save a source to your library and use the citation tools in your document. Check author names, dates, titles, and other source details before submitting.",
    ],
    [
      "Can my supervisor or team review a draft?",
      "Yes. Share a document with collaborators, discuss selected passages through comments and replies, and resolve threads after making revisions. Access depends on the document and workspace permissions.",
    ],
    [
      "Does AI access require a paid plan?",
      "Yes. Choose a paid plan for AI access. Compare the monthly action allowances and usage limits in the pricing section. The examples on this page do not use your credits.",
    ],
  ];
  return (
    <section id="faq" className="sv-faq" aria-labelledby="faq-title">
      <div>
        <h2 id="faq-title">
          {ui("A few things")}<br />
          {ui("you might be wondering.")}</h2>
        <p>
          {ui("Still have a question? ")}<Link href="/contact">{ui("Talk to us.")}</Link>
        </p>
      </div>
      <div>
        {questions.map(([q, a]) => (
          <details key={q}>
            <summary>
              {ui(q)}
              <span aria-hidden>+</span>
            </summary>
            <p>{ui(a)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
