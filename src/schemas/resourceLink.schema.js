const { z } = require('zod');

const resourceLinkDestinationSchema = z.object({
    label: z.string().trim().min(1, 'Cada URL necesita un nombre.').max(80),
    description: z.string().trim().max(240).optional(),
    url: z.string().trim().min(1, 'La URL es obligatoria.').max(500)
});

const resourceLinkFields = {
    title: z.string().trim().min(1, 'El título es obligatorio.').max(80),
    description: z.string().trim().min(1, 'La descripción es obligatoria.').max(240),
    category: z.string().trim().min(1, 'La categoría es obligatoria.').max(40),
    to: z.string().trim().max(500).optional(),
    external: z.boolean(),
    icon: z.enum([
        'cloud',
        'download',
        'shoppingCart',
        'lock',
        'headphones',
        'globe',
        'wifi',
        'fileText',
        'folder',
        'settings',
        'tool',
        'database',
        'truck',
        'shield',
        'monitor',
        'mapPin'
    ]),
    destinations: z.array(resourceLinkDestinationSchema).max(20).optional(),
    note: z.string().trim().max(500).optional()
};

const createResourceLinkSchema = z.object(resourceLinkFields).superRefine((values, context) => {
    const hasDestinations = Boolean(values.destinations?.length);
    if (!hasDestinations && !values.to?.trim()) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'El destino es obligatorio.' });
    }
    if (hasDestinations && (values.external || values.to?.trim())) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Un enlace agrupado no puede tener un destino único.' });
    }
});
const updateResourceLinkSchema = z.object(resourceLinkFields)
    .partial()
    .refine((values) => Object.keys(values).length > 0, 'Indicá al menos un campo para actualizar.');
const reorderResourceLinksSchema = z.object({
    ids: z.array(z.string().min(1)).min(1, 'Debe indicar el orden de los enlaces.')
});
const updateResourceLinkStatusSchema = z.object({
    active: z.boolean()
});

module.exports = {
    createResourceLinkSchema,
    updateResourceLinkSchema,
    reorderResourceLinksSchema,
    updateResourceLinkStatusSchema
};
