/** US states and territories' ISO codes that count as the United States for the trading ban. */
const US_CODES = new Set(["US", "PR", "GU", "VI", "AS", "MP", "UM"]);

export type EligibilityInput = {
  /** The visitor ticked "I am not a US person". */
  attestedNotUs: boolean;
  /** Two-letter country of the request, or null when it could not be told. */
  country: string | null;
  /** This owner was refused before. A refusal sticks. */
  priorRefusal: boolean;
  /** An unknown country is refused in production and allowed on a developer's machine. */
  production: boolean;
};

export type Eligibility = { allowed: true } | { allowed: false; reason: string };

export function isUsCountry(country: string | null): boolean {
  return country !== null && US_CODES.has(country.toUpperCase());
}

export function checkEligibility(input: EligibilityInput): Eligibility {
  if (input.priorRefusal) {
    return { allowed: false, reason: "This address was refused earlier. Agent wallets are not available to it." };
  }
  if (!input.attestedNotUs) {
    return { allowed: false, reason: "Confirm that you are not a US person to create an agent wallet." };
  }
  if (isUsCountry(input.country)) {
    return { allowed: false, reason: "Agent wallets are not available from the United States." };
  }
  if (input.country === null && input.production) {
    return { allowed: false, reason: "Could not tell where this request comes from, so no agent wallet was created." };
  }
  return { allowed: true };
}

/**
 * A request from the US makes the refusal permanent for that address. A missing tick or an unreadable
 * country is not a US finding, so those refusals are stored but do not stick.
 */
export function refusalSticks(input: EligibilityInput, result: Eligibility): boolean {
  return !result.allowed && isUsCountry(input.country);
}
