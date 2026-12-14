import { Landing } from "@/components/landing";
import { SignedInRedirect } from "./SignedInRedirect";

export default function Home() {
  return (
    <>
      <SignedInRedirect />
      <Landing />
    </>
  );
}
