import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Terms of Service | SomVerba AI" };

export default function TermsPage() {
  return <article aria-labelledby="terms-title">
    <h1 id="terms-title">Terms of Service</h1>
    <p>Updated 27 October 2026. These terms describe the conditions for using SomVerba AI’s website, writing workspace and browser extension.</p>
    <h2>Your account and access</h2>
    <p>Provide accurate account information and keep your credentials secure. Only access accounts, documents and workspaces you are authorized to use. Workspace and organization administrators manage membership and shared-content permissions.</p>
    <h2>Your content and academic responsibility</h2>
    <p>You retain ownership of the content you provide. You authorize the service to store and process that content to provide the features you use, including collaboration and requests to AI or research providers. Only upload or share material you have permission to use.</p>
    <p>You are responsible for reviewing generated text, checking citations and complying with your institution’s research and academic-integrity rules. AI output can be inaccurate or incomplete. The service does not guarantee originality, acceptance, grades or a successful defence. Do not present fabricated data, evidence or sources as real research.</p>
    <h2>Acceptable use</h2>
    <p>Do not use the service to violate others’ rights, distribute harmful material, bypass permissions or quotas, compromise security, or disrupt other users. Access may be restricted to protect the service and its users when misuse occurs.</p>
    <h2>Subscriptions and credits</h2>
    <p>Review the plan, billing interval, seat count and price shown before confirming a purchase. Paid services are processed by the payment provider. Subscription status, cancellation controls and available credit balances are shown in your account. Contact support about billing errors or refund requests; these terms do not promise an automatic refund.</p>
    <h2>Availability and leaving the service</h2>
    <p>Features depend on internet access and external providers and may be interrupted or changed. Keep exports of important work. Account settings provide export and deletion controls; active billing or shared administration responsibilities may need to be resolved before deletion.</p>
    <h2>Privacy, questions and changes</h2>
    <p>Read the <Link href="/privacy">Privacy Policy</Link> for how the service handles information. For questions about these terms, contact <a href="mailto:hello@somverba.ai">hello@somverba.ai</a> or use the <Link href="/contact">contact page</Link>. Updated terms will be published on this page with their update date.</p>
  </article>;
}
