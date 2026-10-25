import { PlaceholderPage } from "@/components/nav/placeholder-page";

export default function AdminSystemPage() {
  return (
    <PlaceholderPage
      eyebrow="Admin"
      title="System health"
      description="PostgreSQL services, rate limits, scheduled maintenance, background jobs, and version pinning."
    />
  );
}
