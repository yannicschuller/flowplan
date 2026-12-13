// The in-memory reader in instance and the readers here share the same ZIP errors.
export {
  ZIP_DAMAGED,
  ZIP_INVALID,
  ZIP_TRUNCATED,
  ZIP_TRAILING,
  ZIP_ZIP64,
  ZIP_SPLIT,
  ZIP_DIRECTORY,
  ZIP_ENCRYPTED,
  zipEntryMoved,
  zipEntryCut,
  zipEntryMismatch,
  zipEntryInflate,
  zipEntryPath,
  zipEntryMethod,
  zipError,
} from "@/modules/platform/zip-names";
