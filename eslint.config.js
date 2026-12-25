import ts from 'typescript-eslint'
export default [{ignores:['**/dist/**','playwright-report/**']}, ...ts.configs.recommended]
