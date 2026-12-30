export class VaultError extends Error {
    constructor(code, field = undefined) {
        super(code);
        this.code = code;
        this.field = field;
    }
}
