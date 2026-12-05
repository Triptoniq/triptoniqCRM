import type { Metadata } from "next";
import { PolicyPage } from "@/components/PolicyPage";
import { TERMS } from "@/lib/policies";

export const metadata: Metadata = { title: "Terms of Booking — TripToniq" };

export default function TermsPage() {
  return <PolicyPage policy={TERMS} other={{ href: "/privacy", label: "Privacy Policy" }} />;
}
