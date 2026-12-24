import { useEffect, useRef } from "react";
import { CALL_INFO, type CallLine } from "@/lib/call-script";

/** Shows the lines played so far as chat bubbles: rep left, customer right. */
export function Transcript({ lines }: { lines: CallLine[] }) {
  const boxRef = useRef<HTMLDivElement>(null);

  // Keep the newest line in view. This scrolls only the chat box, so the page
  // itself does not jump around on a phone.
  useEffect(() => {
    const box = boxRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [lines.length]);

  return (
    <div
      ref={boxRef}
      role="log"
      aria-label="Call transcript"
      tabIndex={0}
      className="mt-4 h-80 overflow-y-auto rounded-xl bg-slate-100 p-3 sm:p-4"
    >
      {lines.length === 0 ? (
        <p className="flex h-full items-center justify-center text-center text-sm text-slate-600">
          Press Play or Next line to start the call.
        </p>
      ) : (
        <ol className="space-y-3">
          {lines.map((line, index) => {
            const isCustomer = line.speaker === "customer";
            return (
              // The index is a safe key here: lines are only added at the end.
              <li key={index} className={`flex flex-col ${isCustomer ? "items-end" : "items-start"}`}>
                <span className="mb-1 px-1 text-xs text-slate-600">
                  {isCustomer ? `${CALL_INFO.customerName} (customer)` : `${CALL_INFO.repName} (rep)`}
                </span>
                <p
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 leading-relaxed ${
                    isCustomer ? "rounded-br-sm bg-teal-700 text-white" : "rounded-bl-sm bg-white"
                  }`}
                >
                  {line.text}
                </p>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
