// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
    { ignores: ['dist/', 'node_modules/', 'coverage/'] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        languageOptions: {
            globals: globals.node,
        },
        rules: {
            // console.* filtra datos a los logs; usaremos un logger (F0-10)
            'no-console': 'warn',
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    // _algo = sin usar a propósito (stubs, chequeos exhaustivos con never)
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    // const { campo, ...resto } = obj para QUITAR un campo es válido
                    ignoreRestSiblings: true,
                },
            ],
            // SQL siempre parametrizado ($1, $2...): nada de interpolar ni concatenar
            'no-restricted-syntax': [
                'error',
                {
                    selector:
                        "CallExpression[callee.property.name='query'] > TemplateLiteral.arguments:first-child[expressions.length>0]",
                    message:
                        'No interpoles valores en SQL; usa parámetros ($1, $2...).',
                },
                {
                    selector:
                        "CallExpression[callee.property.name='query'] > BinaryExpression.arguments:first-child[operator='+']",
                    message: 'No concatenes SQL; usa parámetros ($1, $2...).',
                },
            ],
        },
    },
    prettier
);
