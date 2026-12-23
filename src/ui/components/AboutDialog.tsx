import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="about-title">
      <form method="dialog">
        <button className="dialog-close" aria-label="Close">
          <X />
        </button>
        <p className="eyebrow">ABOUT</p>
        <h2 id="about-title">This is a portfolio demo</h2>
        <div className="dialog-copy about">
          <p>Every patient here is synthetic. Please don’t enter real health information.</p>
          <p>
            Havenchart reads FHIR R4 records. You can open a sample patient, or connect a public sandbox with SMART on
            FHIR. Access is read-only, and tokens stay on the server, encrypted.
          </p>
          <p>
            AI answers come from the records you opened, and each statement links to its source. They are not medical
            advice.
          </p>
          <p>
            Leaving the demo or disconnecting deletes any records you imported from a sandbox. Otherwise they are
            removed after your session ends, when the next visitor arrives.
          </p>
        </div>
      </form>
    </dialog>
  );
}
