/** The typed errors that board actions turn into a `?error=` redirect. Kept out of the 'use server' modules. */
import { InvalidGeometryError } from '@/lib/map/geometry';
import { MapFeatureNotFoundError } from '@/lib/map/features';
import { ChecklistItemNotFoundError, ChecklistTextError } from './checklist';
import { TaskCommentBodyError, TaskCommentForbiddenError, TaskCommentNotFoundError } from './comments';
import { InvalidDueDateError } from './due';
import { TaskNotFoundError } from './errors';
import {
  AttachmentNotFoundError, EmptyFileError, FileTooLargeError, TooManyFilesError, UnreadableImageError,
} from './files/attachments';
import { InvalidLabelError, LabelForbiddenError, LabelNameTakenError, LabelNotFoundError } from './labels';
import { InvalidPlaceError } from './place';
import { TaskTextError } from './service';

const TYPED_ERRORS: Array<new (...a: never[]) => Error> = [
  ChecklistItemNotFoundError, ChecklistTextError, TaskCommentNotFoundError, TaskCommentForbiddenError, TaskCommentBodyError,
  LabelNotFoundError, LabelForbiddenError, LabelNameTakenError, InvalidLabelError, InvalidDueDateError, InvalidPlaceError,
  InvalidGeometryError, MapFeatureNotFoundError, TaskNotFoundError, FileTooLargeError, TooManyFilesError, EmptyFileError,
  UnreadableImageError, AttachmentNotFoundError, TaskTextError,
];

/** The message to show for an allow-listed error, or null for anything else (which the caller rethrows). */
export function typedErrorMessage(e: unknown): string | null {
  return e instanceof Error && TYPED_ERRORS.some((C) => e instanceof C) ? e.message : null;
}
