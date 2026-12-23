const crypto = require('crypto');
const mongoose = require('mongoose');
const ResourceLink = require('../models/resourceLink.model.js');
const User = require('../models/user.model.js');

const INTERNAL_PAGE_KEYS = {
    '/DropboxBackup': 'dropboxBackup',
    '/Gestionar': 'gestionar',
    '/comprasDYB': 'comprasDYB',
    '/comprasVNA': 'comprasVNA',
    '/comprasEmepa': 'comprasEmepa',
    '/comprasHidrovia': 'comprasHidrovia',
    '/GestorDeContraseñas': null,
    '/earsTicketera': 'earsTicketera'
};

const DEFAULT_RESOURCE_LINKS = [
    {
        key: 'dropbox-backup',
        title: 'Backups en Dropbox',
        description: 'Cargá fotos, derrotas y logs, o consultá las carpetas de cada embarcación.',
        category: 'Archivos',
        to: '/DropboxBackup',
        external: false,
        pageKey: 'dropboxBackup',
        icon: 'cloud',
        sortOrder: 0
    },
    {
        key: 'gestionar',
        title: 'Gestionar',
        description: 'Accedé a las opciones de descarga e instalación del sistema.',
        category: 'Descargas',
        to: '/Gestionar',
        external: false,
        pageKey: 'gestionar',
        icon: 'download',
        sortOrder: 1
    },
    {
        key: 'compras-dyb',
        title: 'Compras DYB',
        description: 'Ingresá al sistema de compras de DYB y a sus herramientas administrativas.',
        category: 'Compras',
        to: '/comprasDYB',
        external: false,
        pageKey: 'comprasDYB',
        icon: 'shoppingCart',
        sortOrder: 2
    },
    {
        key: 'compras-vna',
        title: 'Compras VNA',
        description: 'Ingresá al sistema de compras de VNA y a sus herramientas administrativas.',
        category: 'Compras',
        to: '/comprasVNA',
        external: false,
        pageKey: 'comprasVNA',
        icon: 'shoppingCart',
        sortOrder: 3
    },
    {
        key: 'compras-emepa',
        title: 'Compras Emepa',
        description: 'Ingresá al sistema de compras de Emepa y a sus herramientas administrativas.',
        category: 'Compras',
        to: '/comprasEmepa',
        external: false,
        pageKey: 'comprasEmepa',
        icon: 'shoppingCart',
        sortOrder: 4
    },
    {
        key: 'compras-hidrovia',
        title: 'Compras Hidrovia',
        description: 'Ingresá al sistema de compras de Hidrovia y a sus herramientas administrativas.',
        category: 'Compras',
        to: '/comprasHidrovia',
        external: false,
        pageKey: 'comprasHidrovia',
        icon: 'shoppingCart',
        sortOrder: 5
    },
    {
        key: 'gestor-contrasenas',
        title: 'Gestor de contraseñas',
        description: 'Abrí Bitwarden para guardar y administrar tus accesos.',
        category: 'Seguridad',
        to: '/GestorDeContraseñas',
        external: false,
        pageKey: null,
        icon: 'lock',
        sortOrder: 6
    },
    {
        key: 'ears-ticketera',
        title: 'Ticketera Ears',
        description: 'Mesa de ayuda del servicio de outsourcing para el personal técnico.',
        category: 'Soporte técnico',
        to: '/earsTicketera',
        external: false,
        pageKey: 'earsTicketera',
        icon: 'headphones',
        sortOrder: 7
    },
    {
        key: 'plataforma-kyte',
        title: 'Plataforma Kyte',
        description: 'Accedé a la plataforma Kyte de Movistar Argentina.',
        category: 'Movistar',
        to: 'https://kiteplatform-movistar-ar.telefonica.com/#/',
        external: true,
        pageKey: null,
        icon: 'globe',
        sortOrder: 8
    },
    {
        key: 'portal-instant-on',
        title: 'Portal Instant On',
        description: 'Ingresá al portal de HPE Instant On para administrar tus redes y dispositivos.',
        category: 'Redes',
        to: 'https://portal.instant-on.hpe.com/login',
        external: true,
        pageKey: null,
        icon: 'wifi',
        sortOrder: 9
    }
];

const DEFAULT_EMEPA_DESTINATIONS = [
    {
        label: 'Acceso al sistema de compras',
        description: 'Ingresar como usuario.',
        url: 'http://gbacompras-emepa.com.ar/emepa/index.php'
    },
    {
        label: 'Acceso de administrador',
        description: 'Herramientas de administración del sistema.',
        url: 'https://gbacompras-emepa.com.ar/emepa/adm/index.php'
    }
];

let defaultLinksSeedPromise = null;

const ensureDefaultResourceLinks = async () => {
    if (!defaultLinksSeedPromise) {
        defaultLinksSeedPromise = (async () => {
            const now = new Date();
            for (const link of DEFAULT_RESOURCE_LINKS) {
                await ResourceLink.updateOne(
                    { key: link.key },
                    {
                        $setOnInsert: {
                            ...link,
                            active: true,
                            createdAt: now,
                            updatedAt: now
                        }
                    },
                    { upsert: true, timestamps: false }
                );
            }

            await ResourceLink.updateOne(
                {
                    key: 'compras-emepa',
                    to: '/comprasEmepa',
                    external: false,
                    updatedBy: null,
                    $or: [
                        { destinations: { $exists: false } },
                        { destinations: { $size: 0 } }
                    ]
                },
                {
                    $set: {
                        to: '',
                        pageKey: null,
                        destinations: DEFAULT_EMEPA_DESTINATIONS,
                        note: 'Plataforma interna para administrar proveedores, solicitudes de compra, aprobaciones y seguimiento de facturas.',
                        updatedAt: now
                    }
                },
                { timestamps: false }
            );
        })();
    }

    try {
        await defaultLinksSeedPromise;
    } catch (error) {
        defaultLinksSeedPromise = null;
        throw error;
    }
};

const invalidDestination = (message) => Object.assign(new Error(message), { statusCode: 400 });

const validateExternalUrl = (value) => {
    let parsedUrl;
    try {
        parsedUrl = new URL(value);
    } catch {
        throw invalidDestination('Ingresá una URL válida para el enlace.');
    }

    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        throw invalidDestination('Los enlaces externos solo pueden usar HTTP o HTTPS.');
    }
};

const resolvePageKey = (external, destination, destinations = []) => {
    if (destinations.length > 0) {
        if (external || destination) {
            throw invalidDestination('Un enlace agrupado no puede tener un destino único.');
        }
        destinations.forEach((item) => validateExternalUrl(item.url));
        return null;
    }

    if (external) {
        validateExternalUrl(destination);
        return null;
    }

    if (!Object.prototype.hasOwnProperty.call(INTERNAL_PAGE_KEYS, destination)) {
        throw invalidDestination('Seleccioná una página interna disponible.');
    }
    return INTERNAL_PAGE_KEYS[destination];
};

const getOrderedResourceLinks = () => ResourceLink.find().sort({ sortOrder: 1, title: 1 }).lean();

const getResourceLinks = async (req, res) => {
    try {
        await ensureDefaultResourceLinks();
        const user = await User.findById(req.user.id).select('pageAccess');
        if (!user) {
            return res.status(404).json({ message: 'Usuario no encontrado.' });
        }

        const links = await ResourceLink.find({ active: true }).sort({ sortOrder: 1, title: 1 }).lean();
        const visibleLinks = links.filter((link) => {
            if (!link.pageKey) return true;
            const permission = user.pageAccess instanceof Map
                ? user.pageAccess.get(link.pageKey)
                : user.pageAccess?.[link.pageKey];
            return permission !== false && permission?.access !== false;
        });

        return res.json(visibleLinks.map((link) => {
            const isCollection = link.destinations?.length > 0;
            const { destinations, note, ...publicLink } = link;
            return {
                ...publicLink,
                isCollection,
                destinationCount: destinations?.length || 0,
                legacyTo: link.key === 'compras-emepa' && isCollection ? '/comprasEmepa' : null,
                to: isCollection ? `/resourceLinks/${link._id}` : link.to,
                external: isCollection ? false : link.external
            };
        }));
    } catch (error) {
        console.error('Error al obtener los enlaces:', error);
        return res.status(500).json({ message: 'No se pudieron cargar los enlaces.' });
    }
};

const getResourceLinkDestinations = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ message: 'El identificador del enlace no es válido.' });
        }

        const link = await ResourceLink.findOne({ _id: req.params.id, active: true })
            .select('title description category note destinations')
            .lean();
        if (!link || !link.destinations?.length) {
            return res.status(404).json({ message: 'No se encontró el grupo de enlaces.' });
        }

        return res.json({
            title: link.title,
            description: link.description,
            category: link.category,
            note: link.note || '',
            destinations: link.destinations
        });
    } catch (error) {
        console.error('Error al obtener los destinos del enlace:', error);
        return res.status(500).json({ message: 'No se pudieron cargar las opciones del enlace.' });
    }
};

const getAdminResourceLinks = async (req, res) => {
    try {
        await ensureDefaultResourceLinks();
        return res.json(await getOrderedResourceLinks());
    } catch (error) {
        console.error('Error al obtener el catálogo administrable:', error);
        return res.status(500).json({ message: 'No se pudo cargar el catálogo de enlaces.' });
    }
};

const createResourceLink = async (req, res) => {
    try {
        await ensureDefaultResourceLinks();
        const values = {
            title: req.body.title.trim(),
            description: req.body.description.trim(),
            category: req.body.category.trim(),
            to: (req.body.to || '').trim(),
            external: req.body.external,
            icon: req.body.icon,
            destinations: (req.body.destinations || []).map((item) => ({
                label: item.label.trim(),
                description: (item.description || '').trim(),
                url: item.url.trim()
            })),
            note: (req.body.note || '').trim()
        };
        const pageKey = resolvePageKey(values.external, values.to, values.destinations);
        const lastLink = await ResourceLink.findOne().sort({ sortOrder: -1 }).select('sortOrder').lean();
        const link = await ResourceLink.create({
            ...values,
            key: `custom-${crypto.randomBytes(12).toString('hex')}`,
            pageKey,
            sortOrder: lastLink ? lastLink.sortOrder + 1 : 0,
            createdBy: req.user.id,
            updatedBy: req.user.id
        });

        return res.status(201).json({ link });
    } catch (error) {
        if (error.statusCode === 400) {
            return res.status(error.statusCode).json({ message: error.message });
        }
        console.error('Error al crear el enlace:', error);
        return res.status(500).json({ message: 'No se pudo crear el enlace.' });
    }
};

const updateResourceLink = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ message: 'El identificador del enlace no es válido.' });
        }

        const link = await ResourceLink.findById(req.params.id);
        if (!link) {
            return res.status(404).json({ message: 'No se encontró el enlace.' });
        }

        const nextValues = {
            title: req.body.title === undefined ? link.title : req.body.title.trim(),
            description: req.body.description === undefined ? link.description : req.body.description.trim(),
            category: req.body.category === undefined ? link.category : req.body.category.trim(),
            to: req.body.to === undefined ? link.to : (req.body.to || '').trim(),
            external: req.body.external === undefined ? link.external : req.body.external,
            icon: req.body.icon === undefined ? link.icon : req.body.icon,
            destinations: req.body.destinations === undefined
                ? link.destinations.map((item) => ({
                    label: item.label,
                    description: item.description,
                    url: item.url
                }))
                : req.body.destinations.map((item) => ({
                    label: item.label.trim(),
                    description: (item.description || '').trim(),
                    url: item.url.trim()
                })),
            note: req.body.note === undefined ? link.note : req.body.note.trim()
        };
        const pageKey = resolvePageKey(nextValues.external, nextValues.to, nextValues.destinations);

        Object.assign(link, nextValues, { pageKey, updatedBy: req.user.id });
        await link.save();
        return res.json({ link });
    } catch (error) {
        if (error.statusCode === 400) {
            return res.status(error.statusCode).json({ message: error.message });
        }
        console.error('Error al actualizar el enlace:', error);
        return res.status(500).json({ message: 'No se pudo actualizar el enlace.' });
    }
};

const updateResourceLinkStatus = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) {
            return res.status(400).json({ message: 'El identificador del enlace no es válido.' });
        }

        const link = await ResourceLink.findByIdAndUpdate(
            req.params.id,
            { active: req.body.active, updatedBy: req.user.id },
            { new: true, runValidators: true }
        );
        if (!link) {
            return res.status(404).json({ message: 'No se encontró el enlace.' });
        }
        return res.json({ link });
    } catch (error) {
        console.error('Error al cambiar el estado del enlace:', error);
        return res.status(500).json({ message: 'No se pudo cambiar el estado del enlace.' });
    }
};

const reorderResourceLinks = async (req, res) => {
    try {
        const ids = req.body.ids;
        if (new Set(ids).size !== ids.length || ids.some((id) => !mongoose.isValidObjectId(id))) {
            return res.status(400).json({ message: 'El orden contiene identificadores repetidos o inválidos.' });
        }

        const currentLinks = await ResourceLink.find().select('_id').lean();
        const currentIds = new Set(currentLinks.map((link) => String(link._id)));
        if (ids.length !== currentIds.size || ids.some((id) => !currentIds.has(id))) {
            return res.status(400).json({ message: 'El orden debe incluir todos los enlaces del catálogo.' });
        }

        const updatedAt = new Date();
        await ResourceLink.bulkWrite(ids.map((id, sortOrder) => ({
            updateOne: {
                filter: { _id: id },
                update: {
                    $set: { sortOrder, updatedBy: req.user.id, updatedAt }
                }
            }
        })));

        return res.json({ links: await getOrderedResourceLinks() });
    } catch (error) {
        console.error('Error al reordenar los enlaces:', error);
        return res.status(500).json({ message: 'No se pudo guardar el orden de los enlaces.' });
    }
};

module.exports = {
    getResourceLinks,
    getResourceLinkDestinations,
    getAdminResourceLinks,
    createResourceLink,
    updateResourceLink,
    updateResourceLinkStatus,
    reorderResourceLinks
};
