import App from "@/components/App";

export default function Page() {
  return (
    <>
      <div className="mb-6 print:hidden">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Get the headcount right, every dinner.</h1>
        <p className="mt-1 max-w-3xl text-stone-600 dark:text-stone-400">
          Upload the event workbook. Every guest is invited, silent guests are reminded twice, vague replies get one clarifying email, seats are allocated VIPs-first against
          venue capacity, and when the RSVP window closes the host gets one email with the final headcount and dietary counts.
        </p>
      </div>
      <App />
    </>
  );
}
