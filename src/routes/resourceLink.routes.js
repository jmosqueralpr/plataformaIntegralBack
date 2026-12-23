const express = require('express');
const { authRequired } = require('../middlewares/validateToken.js');
const { adminRequired } = require('../middlewares/admin.middleware.js');
const { verifyPageAccess } = require('../middlewares/verifyPageAccess.js');
const { validateSchema } = require('../middlewares/validator.middleware.js');
const {
    createResourceLinkSchema,
    updateResourceLinkSchema,
    reorderResourceLinksSchema,
    updateResourceLinkStatusSchema
} = require('../schemas/resourceLink.schema.js');
const {
    getResourceLinks,
    getResourceLinkDestinations,
    getAdminResourceLinks,
    createResourceLink,
    updateResourceLink,
    updateResourceLinkStatus,
    reorderResourceLinks
} = require('../controllers/resourceLink.controller.js');

const router = express.Router();

router.get('/resource-links', authRequired, verifyPageAccess('dashEnlaces'), getResourceLinks);
router.get('/resource-links/:id', authRequired, verifyPageAccess('dashEnlaces'), getResourceLinkDestinations);
router.get('/admin/resource-links', authRequired, adminRequired, getAdminResourceLinks);
router.post(
    '/admin/resource-links',
    authRequired,
    adminRequired,
    validateSchema(createResourceLinkSchema),
    createResourceLink
);
router.patch(
    '/admin/resource-links/order',
    authRequired,
    adminRequired,
    validateSchema(reorderResourceLinksSchema),
    reorderResourceLinks
);
router.patch(
    '/admin/resource-links/:id/active',
    authRequired,
    adminRequired,
    validateSchema(updateResourceLinkStatusSchema),
    updateResourceLinkStatus
);
router.patch(
    '/admin/resource-links/:id',
    authRequired,
    adminRequired,
    validateSchema(updateResourceLinkSchema),
    updateResourceLink
);

module.exports = router;
