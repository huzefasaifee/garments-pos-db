// const sqlite3 = require('sqlite3').verbose();
// const bcrypt = require('bcryptjs');
// const path = require('path');
// const readline = require('readline');

// // Create readline interface for secure input
// const rl = readline.createInterface({
//     input: process.stdin,
//     output: process.stdout
// });

// // Function to prompt for input
// const question = (query) => new Promise((resolve) => rl.question(query, resolve));

// async function changePassword() {
//     try {
//         // Get database path
//         const dbPath = path.resolve(__dirname, '../db/pos_database.db');
        
//         // Connect to database
//         const db = new sqlite3.Database(dbPath, async (err) => {
//             if (err) {
//                 console.error('Error connecting to database:', err.message);
//                 process.exit(1);
//             }
            
//             try {
//                 // Get username and verify current password
//                 const username = await question('Enter username: ');
//                 const currentPassword = await question('Enter current password: ');
                
//                 // Get user from database
//                 db.get('SELECT * FROM users WHERE username = ?', [username], async (err, user) => {
//                     if (err) {
//                         throw err;
//                     }
                    
//                     if (!user) {
//                         throw new Error('User not found');
//                     }
                    
//                     // Verify current password
//                     const isValid = bcrypt.compareSync(currentPassword, user.password);
//                     if (!isValid) {
//                         throw new Error('Current password is incorrect');
//                     }

//                     // If changing owner password, verify user is owner
//                     if (user.role === 'OWNER') {
//                         // Get the role of the user making the change
//                         console.log('\nChanging owner password requires owner verification.');
//                         const verifyUsername = await question('Enter owner username for verification: ');
//                         const verifyPassword = await question('Enter owner password for verification: ');

//                         const verifyUser = await new Promise((resolve, reject) => {
//                             db.get('SELECT * FROM users WHERE username = ? AND role = ?', 
//                                 [verifyUsername, 'OWNER'], 
//                                 (err, row) => {
//                                     if (err) reject(err);
//                                     resolve(row);
//                                 });
//                         });

//                         if (!verifyUser || !bcrypt.compareSync(verifyPassword, verifyUser.password)) {
//                             throw new Error('Owner verification failed');
//                         }
//                     }
                    
//                     // Get and verify new password
//                     const newPassword = await question('\nEnter new password (min 8 characters): ');
//                     const confirmPassword = await question('Confirm new password: ');
                    
//                     if (newPassword.length < 8) {
//                         throw new Error('Password must be at least 8 characters long');
//                     }
                    
//                     if (newPassword !== confirmPassword) {
//                         throw new Error('Passwords do not match');
//                     }
                    
//                     // Hash new password
//                     const hashedPassword = bcrypt.hashSync(newPassword, 10);
                    
//                     // Update password
//                     db.run('UPDATE users SET password = ? WHERE username = ?',
//                         [hashedPassword, username],
//                         function(err) {
//                             if (err) {
//                                 throw err;
//                             }
                            
//                             console.log('\nPassword updated successfully!');
//                             db.close();
//                             rl.close();
//                         });
//                 });
                
//             } catch (error) {
//                 console.error('\nError:', error.message);
//                 db.close();
//                 rl.close();
//                 process.exit(1);
//             }
//         });
        
//     } catch (error) {
//         console.error('\nError:', error.message);
//         rl.close();
//         process.exit(1);
//     }
// }

// // Run the script
// console.log('Change Password\n');
// changePassword();

const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcryptjs');
const path = require('path');
const readline = require('readline');

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const question = (query) => new Promise((resolve) => rl.question(query, resolve));

function dbGet(db, sql, params) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
}

function dbRun(db, sql, params) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
}

async function changePassword() {
    //const dbPath = path.resolve(__dirname, '../db/pos_database.db');
    const dbPath = '\\wsl.localhost\Ubuntu-22.04\home\posuser\projects\garments-pos\backend\db\pos_database.db'; // WSL2 absolute path    const db = new sqlite3.Database(dbPath);
    const db = new sqlite3.Database(dbPath);
    try {
        const username = await question('Enter username: ');
        const currentPassword = await question('Enter current password: ');

        const user = await dbGet(db, 'SELECT * FROM users WHERE username = ?', [username]);
        if (!user) throw new Error('User not found');

        if (!bcrypt.compareSync(currentPassword, user.password)) {
            throw new Error('Current password is incorrect');
        }

        if (user.role === 'OWNER') {
            console.log('\nChanging owner password requires owner verification.');
            const verifyUsername = await question('Enter owner username for verification: ');
            const verifyPassword = await question('Enter owner password for verification: ');

            const verifyUser = await dbGet(db, 'SELECT * FROM users WHERE username = ? AND role = ?', [verifyUsername, 'OWNER']);
            if (!verifyUser || !bcrypt.compareSync(verifyPassword, verifyUser.password)) {
                throw new Error('Owner verification failed');
            }
        }

        const newPassword = await question('\nEnter new password (min 8 characters): ');
        const confirmPassword = await question('Confirm new password: ');

        if (newPassword.length < 8) throw new Error('Password must be at least 8 characters long');
        if (newPassword !== confirmPassword) throw new Error('Passwords do not match');

        const hashedPassword = bcrypt.hashSync(newPassword, 10);
        await dbRun(db, 'UPDATE users SET password = ? WHERE username = ?', [hashedPassword, username]);

        console.log('\nPassword updated successfully!');
    } catch (error) {
        console.error('\nError:', error.message);
        process.exitCode = 1;
    } finally {
        db.close();
        rl.close();
    }
}

console.log('Change Password\n');
changePassword();