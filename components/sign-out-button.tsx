export function SignOutButton({ className = "" }: { className?: string }) {
  return (
    <form action="/auth/signout" method="post">
      <button
        type="submit"
        className={`min-h-11 rounded-lg px-3 text-sm font-medium text-neutral-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-neutral-900 ${className}`}
      >
        Log out
      </button>
    </form>
  );
}
