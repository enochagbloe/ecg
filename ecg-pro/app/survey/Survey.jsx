"use client";
import React, { useState } from "react";
import data from "../../libs/questions.json";
import "./survey.css";

export default function Survey() {
  const [step, go] = useState(0);
  const [answers, set] = useState([]);
  const [email, address] = useState("");
  const [accepted, ack] = useState(false);
  const [busy, sending] = useState(false);
  const [error, warn] = useState("");
  const segment = data.segments[data.category[1].indexOf(answers[0])];
  const question = step === 0 ? data.category : data[segment]?.[step - 1];
  function move(n) {
    warn("");
    go(n);
    requestAnimationFrame(() =>
      document.getElementById("survey-title")?.focus(),
    );
  }
  async function submit(e) {
    e.preventDefault();
    if (step < 6) {
      if (answers[step] != null) move(step + 1);
      return;
    }
    if (busy) return;
    sending(true);
    try {
      const r = await fetch(
        "/api/v1/market-survey",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "omit",
          body: JSON.stringify({
            answers,
            email: email.trim().toLowerCase(),
            accepted,
            website: e.target.elements.website.value,
          }),
          signal: AbortSignal.timeout(15000),
        },
      );
      if (r.status !== 201 || !(await r.json()).ok)
        throw Error(
          r.status === 429
            ? "Too many attempts. Please try later."
            : "Could not save. Check your answers and email, then try again.",
        );
      address("");
      set([]);
      move(7);
    } catch (err) {
      warn(err.message + " Your answers are still here.");
    } finally {
      sending(false);
    }
  }
  return (
    <section id="survey" className="research">
      <div>
        <strong className="section-kicker">GRIDLoRa / PRODUCT RESEARCH</strong>
        {step < 0 ? (
          <>
            <h2>Help Us Build a Smarter GridLoRa</h2>
            <p>
              Electricity monitoring should work for everyone, from homes to
              businesses and industrial facilities. Tell us what matters most to
              you and help shape the future of GridLoRa.
            </p>
            <button onClick={() => move(0)}>Take the 1-Minute Survey</button>
          </>
        ) : step === 7 ? (
          <h2 id="survey-title" tabIndex={-1}>
            Thank you for helping shape GridLoRa! Your feedback will help us
            build electricity monitoring solutions that meet real customer
            needs.
          </h2>
        ) : (
          <form onSubmit={submit}>
            <p>
              Proposed features · No purchase or subscription · Email required
              at the end
            </p>
            <small>
              {step < 6
                ? "Question " + (step + 1) + " of 6"
                : "6 of 6 complete"}
            </small>
            <progress value={Math.min(step + 1, 6)} max="6" />
            <div key={step} className="question">
              <h2 id="survey-title" tabIndex={-1}>
                {question?.[0] || "One Last Step!"}
              </h2>
              {question ? (
                <div
                  role="radiogroup"
                  aria-labelledby="survey-title"
                  className={step === 2 ? "rating" : ""}
                >
                  {question[1].map((value) => (
                    <label key={value}>
                      <input
                        type="radio"
                        name="choice"
                        checked={answers[step] === value}
                        onChange={() => {
                          const next =
                            step === 0 && answers[0] !== value
                              ? []
                              : [...answers];
                          next[step] = value;
                          set(next);
                        }}
                      />
                      {value}
                    </label>
                  ))}
                  {step === 2 && (
                    <small>1 · No value　　　 5 · Extremely valuable</small>
                  )}
                </div>
              ) : (
                <>
                  <p>
                    Thank you for helping us understand your electricity
                    monitoring needs. Please provide your email address to
                    complete the survey.
                  </p>
                  <label>
                    Email Address — Required
                    <input
                      type="email"
                      required
                      pattern=".+@.+[.].+"
                      maxLength={254}
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => address(e.target.value.trim())}
                    />
                  </label>
                  <input hidden name="website" autoComplete="off" />
                  <p>
                    Your email and responses will be stored securely for
                    GridLoRa product research and market validation. Completing
                    this survey does not sign you up for a subscription or
                    marketing emails.
                  </p>
                  <a href="/privacy" target="_blank" rel="noopener">
                    Read our privacy policy ↗
                  </a>
                  <label>
                    <input
                      required
                      type="checkbox"
                      checked={accepted}
                      onChange={(e) => ack(e.target.checked)}
                    />
                    I acknowledge the privacy notice.
                  </label>
                </>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            <button
              type="button"
              disabled={busy}
              onClick={() => move(step - 1)}
            >
              Back
            </button>{" "}
            <button
              disabled={
                busy || (step < 6 ? answers[step] == null : !accepted || !email)
              }
            >
              {step < 6
                ? "Next →"
                : busy
                  ? "Submitting…"
                  : "Submit My Feedback"}
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
export function Privacy() {
  return (
    <main className="research">
      <div>
        <a href="/survey">GridLoRa / Survey</a>
        <h2>Survey privacy policy</h2>
        <p>
          We collect your email, six responses, acknowledgment and submission
          time to understand electricity challenges, compare proposed features
          and assess price and pilot interest. Only authorized dashboard staff
          can review or export individual responses. We send no emails and
          create no mailing list.
        </p>
        <p>
          We keep identifiable responses while this research is active, then
          delete them. We may keep anonymous summaries. To request earlier
          deletion, privately message{" "}
          <a href="https://www.tiktok.com/@codewithenoch">@codewithenoch</a>{" "}
          with “Survey deletion”. We will verify your request privately. Never
          post your email publicly.
        </p>
      </div>
    </main>
  );
}

