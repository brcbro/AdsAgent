import { useState } from "react";
import { UserRound } from "lucide-react";
import { setMyName, useMe } from "@/lib/me";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Hint, Input, Label } from "../ui/primitives";

/** Enter or change the name colleagues see. */
export function NameDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} size="sm" title="What should your team call you?" description="Your name appears on the videos, chats and approvals you make.">
      <NameForm onDone={() => onOpenChange(false)} />
    </Dialog>
  );
}

function NameForm({ onDone }: { onDone: () => void }) {
  const me = useMe();
  const [name, setName] = useState(me.name);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { setMyName(name); onDone(); } }}>
      <div>
        <Label htmlFor="team-name">Name</Label>
        <Input id="team-name" autoFocus value={name} maxLength={80} autoComplete="name" onChange={(e) => setName(e.target.value)} />
        <Hint>Use the same name on every computer. Work you have already done keeps the name it was made with.</Hint>
      </div>
      <div className="flex justify-end"><Button type="submit" variant="primary" disabled={!name.trim()}>Save name</Button></div>
    </form>
  );
}

/** Shown until this browser has a name, so new work doesn't go unattributed. Never in the way of the work itself. */
export function NameBanner() {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [later, setLater] = useState(false);
  return (
    <>
      {me.ready && !me.name && !later && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-line bg-accent-subtle px-4 py-1.5 text-sm text-fg">
          <UserRound className="size-4 shrink-0 text-accent max-sm:hidden" aria-hidden />
          <span>Add your name so your team can see what you make.</span>
          <span className="flex gap-1">
            <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Add name</Button>
            <Button size="sm" variant="ghost" onClick={() => setLater(true)}>Not now</Button>
          </span>
        </div>
      )}
      <NameDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
