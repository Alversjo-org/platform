/** Feedback errors, in their own module so helpers and services can import them without a cycle. */
export class FeedbackNotFoundError extends Error {
  constructor(message = 'Feedback not found') { super(message); this.name = 'FeedbackNotFoundError'; }
}

export class FeedbackInputError extends Error {
  constructor(message: string) { super(message); this.name = 'FeedbackInputError'; }
}

export class FeedbackForbiddenError extends Error {
  constructor(message = 'You can no longer change this feedback') { super(message); this.name = 'FeedbackForbiddenError'; }
}
