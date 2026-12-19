import {
  confirmSignIn,
  confirmSignUp,
  fetchAuthSession,
  getCurrentUser,
  resendSignUpCode,
  signIn,
  signOut,
  signUp,
} from 'aws-amplify/auth';
import { Amplify } from 'aws-amplify';

Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId: import.meta.env.VITE_COGNITO_USER_POOL_ID,
      userPoolClientId: import.meta.env.VITE_COGNITO_CLIENT_ID,
    },
  },
});

export const UNEXPECTED_STEP_MESSAGE =
  "We couldn't start sign-in for that email. If you're new here, create an account first; otherwise check the address and try again.";

const FRIENDLY: Record<string, string> = {
  CodeMismatchException: "That code isn't right. Check the latest email and try again.",
  ExpiredCodeException: 'That code has expired. Request a new one.',
  NotAuthorizedException: "We couldn't sign you in. Request a new code and try again.",
  UserNotFoundException: UNEXPECTED_STEP_MESSAGE,
  UsernameExistsException: 'That email already has an account. Sign in instead.',
  LimitExceededException: 'Too many attempts. Please wait a few minutes and try again.',
  TooManyRequestsException: 'Too many attempts. Please wait a few minutes and try again.',
  TooManyFailedAttemptsException: 'Too many attempts. Please wait a few minutes and try again.',
  InvalidParameterException: 'Please check your email and mobile number and try again.',
};

/** Turn Cognito/Amplify errors into something a traveller can act on. */
export function friendlyError(e: unknown): string {
  const err = e as { name?: string; message?: string };
  if (err.message === UNEXPECTED_STEP_MESSAGE) return err.message;
  const known = FRIENDLY[err.name ?? ''];
  if (known) return known;
  // Plain Errors are ours (e.g. phone validation, API messages) and already user-readable.
  if (err.name === 'Error' && err.message) return err.message;
  return 'Something went wrong. Please try again.';
}

export type Step = 'otp' | 'confirm-signup' | 'done';

/** Sign up without a password; Cognito emails a confirmation code. */
export async function startSignUp(email: string, phone: string): Promise<void> {
  await signUp({ username: email, options: { userAttributes: { email, phone_number: phone } } });
}

export async function confirmSignup(email: string, code: string): Promise<void> {
  await confirmSignUp({ username: email, confirmationCode: code });
}

export const resendConfirmation = (email: string) => resendSignUpCode({ username: email });

/** Passwordless sign-in: Cognito emails a one-time code. */
export async function startSignIn(email: string): Promise<Step> {
  const out = await signIn({
    username: email,
    options: { authFlowType: 'USER_AUTH', preferredChallenge: 'EMAIL_OTP' },
  });
  switch (out.nextStep.signInStep) {
    case 'CONFIRM_SIGN_IN_WITH_EMAIL_CODE':
      return 'otp';
    case 'CONFIRM_SIGN_UP':
      return 'confirm-signup';
    case 'DONE':
      return 'done';
    default:
      // Cognito hides whether an email is registered, so an unknown email can surface as odd steps
      // (e.g. RESET_PASSWORD). Keep the code for debugging, show a friendly message.
      console.warn('Unexpected sign-in step:', out.nextStep.signInStep);
      throw new Error(UNEXPECTED_STEP_MESSAGE);
  }
}

export async function submitOtp(code: string): Promise<void> {
  const out = await confirmSignIn({ challengeResponse: code });
  if (!out.isSignedIn) throw new Error('That code did not complete sign-in. Try again.');
}

export async function currentUserEmail(): Promise<string | null> {
  try {
    const u = await getCurrentUser();
    return u.signInDetails?.loginId ?? u.username;
  } catch {
    return null;
  }
}

/** The API authorizer checks the ID token (its audience is our app client). */
export async function idToken(): Promise<string> {
  const s = await fetchAuthSession();
  const t = s.tokens?.idToken?.toString();
  if (!t) throw new Error('Not signed in');
  return t;
}

export const logout = () => signOut();
