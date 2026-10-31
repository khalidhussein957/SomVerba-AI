import {getUiText} from "@/i18n/server";
import {useUiText} from "@/i18n/use-ui-text";
import type { Metadata } from "next";
import {Link as Link} from "@/i18n/navigation";

export async function generateMetadata():Promise<Metadata>{const ui=await getUiText();return {title:ui("Privacy Policy")+" | SomVerba AI"};}

export default function PrivacyPage() {
  const ui = useUiText();

  return <article aria-labelledby="privacy-title">
    <h1 id="privacy-title">{ui("Privacy Policy")}</h1>
    <p>{ui("Updated 27 October 2026. This notice explains how information is used by the SomVerba AI writing workspace and browser extension.")}</p>
    <h2>{ui("Information used to provide the service")}</h2>
    <p>{ui("The service stores account details such as your name, email, optional phone number, authentication records and preferences. It also stores content you save, including documents, research sources, proposal drafts, comments, conversations and workspace membership. Usage records, credit transactions and subscription records support quotas, billing and account administration.")}</p>
    <h2>{ui("AI, research and service providers")}</h2>
    <p>{ui("When you use AI features, the text and relevant project or conversation context needed for that request are sent to the configured AI provider. Research searches send search terms to external research services. Database hosting, email delivery, authentication integrations and payment processing use service providers. Payment details entered on a payment provider’s page are handled by that provider. Their handling of data is also governed by their own policies. Contact us before submitting information with special confidentiality requirements.")}</p>
    <h2>{ui("Collaboration and the extension")}</h2>
    <p>{ui("Content shared through documents, teams or organizations is accessible according to the permissions you or your workspace administrators grant. Other participants may retain copies or exports. The extension sends text you submit to its writing or chat tools to the service for processing. Connecting the extension creates a token that can be revoked.")}</p>
    <h2>{ui("Cookies and local recovery")}</h2>
    <p>{ui("Authentication uses cookies to maintain your session. Drafts, recovery copies and preferences can also be stored in your browser or extension storage. These local copies can remain on that device after you leave a page. Use the recovery controls to remove copies you no longer need, and clear site or extension storage before handing a shared device to someone else.")}</p>
    <h2>{ui("Retention and your controls")}</h2>
    <p>{ui("You can export account data and request account deletion through account settings. Active subscriptions or administration responsibilities may need to be resolved first. Deleting an account does not erase copies already exported by collaborators or local browser copies. Some records may remain in backups or with external providers according to their retention processes. Contact us for questions about access, correction, deletion or retention.")}</p>
    <h2>{ui("Contact and updates")}</h2>
    <p>{ui("For privacy questions, email ")}<a href="mailto:hello@somverba.ai">{ui("hello@somverba.ai")}</a>{ui(" or visit ")}<Link href="/contact">{ui("Contact")}</Link>{ui(". Changes to this notice will be published here with an updated date. Read our ")}<Link href="/terms">{ui("Terms of Service")}</Link>{ui(" for rules on using the workspace.")}</p>
  </article>;
}
