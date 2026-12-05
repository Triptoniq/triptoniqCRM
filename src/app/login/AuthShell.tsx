import Image from "next/image";
import "./login.css";

/** Branded two-panel frame shared by sign-in, forgot, set-password and setup. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="v2-login-body">
      {/* Left panel */}
      <div className="left-panel">
        <div className="left-inner">
          <Image
            className="logo-img"
            src="/brand/logo-full-dark.svg"
            alt="TripToniq — Travel. Thrive. Transcend."
            width={300}
            height={120}
            priority
          />
          <div className="left-copy">
            <p className="tagline-sub">Your Travel Toniq, One Journey at a Time</p>
          </div>
        </div>

        {/* Airplane animation */}
        <div className="plane-wrap">
          <svg
            viewBox="0 0 1000 180"
            preserveAspectRatio="xMidYMax meet"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              className="flight-route"
              d="M 0 140 C 150 140, 250 60, 420 80 C 590 100, 600 150, 750 140 C 880 130, 950 80, 1000 70"
            />
            <text className="plane">{"✈"}</text>
          </svg>
        </div>
      </div>

      {/* Right panel */}
      <div className="right-panel">
        <div className="form-col">
          <div className="mobile-logo">
            <Image
              src="/brand/logo-full.svg"
              alt="TripToniq"
              width={160}
              height={64}
              priority
            />
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

/** Fail-closed gate shown when no active Super Admin exists. */
export function SetupRequired() {
  return (
    <div className="v2-login-card">
      <h2>Setup required</h2>
      <p className="sub">Travis has no active Super Admin yet</p>
      <div className="auth-note">
        Sign-in is locked until the founder account exists. In the Supabase
        dashboard:
        <ol>
          <li>
            <b>Authentication → Users → Add user</b>{" "}— enter the founder&apos;s
            email and a password (tick “Auto confirm”).
          </li>
          <li>
            <b>SQL editor</b> — run{" "}
            <code>select public.bootstrap_super_admin(&apos;founder@email&apos;);</code>
          </li>
          <li>Reload this page and sign in. Invite everyone else from Settings → Team.</li>
        </ol>
      </div>
    </div>
  );
}
