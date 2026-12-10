const fs = require('node:fs');
const path = require('node:path');

// Read only the directory locator; never trigger a pending migration from a test worker.
module.exports = function resolveConfigurationDirectory(appData) {
    const cabin = path.join(appData, 'Cabin');
    const locator = path.join(cabin, 'settings-location.json');
    if (fs.existsSync(locator)) {
        const { directory } = JSON.parse(fs.readFileSync(locator, 'utf8'));
        if (
            typeof directory !== 'string' ||
            !path.isAbsolute(directory) ||
            !fs.statSync(directory).isDirectory()
        ) {
            throw new Error('Configuration directory unavailable');
        }
        return directory;
    }
    return (
        [
            cabin,
            path.join(appData, 'multichrome'),
            path.join(appData, 'MultiChrome'),
        ].find((directory) =>
            fs.existsSync(path.join(directory, 'app-settings.json')),
        ) || cabin
    );
};
