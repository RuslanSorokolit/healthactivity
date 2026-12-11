/** Email codes for sign-up and password reset: how long they live and how often they can be sent. */
export const CODE_TTL_MIN = 15;
export const MAX_CODE_ATTEMPTS = 5;
export const RESEND_AFTER_S = 60;
export const PER_EMAIL_PER_HOUR = 5;
export const PER_IP_PER_HOUR = 10;
/** All codes per 24 hours: personal Gmail sends at most 500 letters a day. */
export const APP_CODES_PER_DAY = 200;
/** A person needs a few seconds to fill in the form; bots post at once. */
export const MIN_FORM_SECONDS = 3;
export const MAX_FORM_AGE_H = 12;
export const MIN_PASSWORD = 8;
