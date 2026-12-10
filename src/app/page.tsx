import { Verifier } from "@/components/Verifier";
import { getMessages } from "@/i18n";

export default function Page() {
  return <Verifier messages={getMessages()} />;
}
